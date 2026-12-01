import { and, eq, gt, isNull } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { createSession } from '@/server/auth/session'
import { generateToken, hashToken } from '@/server/auth/tokens'
import { FireberryProvider } from '@/server/crm/fireberry'
import { getDb, schema } from '@/server/db'
import { log } from '@/server/log'

/**
 * Signing someone in because they are signed in to the CRM.
 *
 * The CRM tells our panel who is looking at it, but only inside the browser,
 * where anyone can say anything. So we do not take its word: we hand the
 * browser a nonce, the panel writes it into a CRM record through the CRM's own
 * session, and we read the record back with our API key. Whoever the CRM says
 * created that record is who we sign in. Nobody types anything.
 *
 * The nonce lives two minutes and works once, and only in the browser that
 * asked for it: the CRM record it is written into can be read by other CRM
 * users, so the nonce alone must open nothing. A second secret stays in a
 * cookie of the asking browser and never goes near the CRM.
 */
const NONCE_TTL_MS = 2 * 60 * 1000
const CRM_USER_OBJECT = 9
const NONCE = /^[A-Za-z0-9_-]{20,100}$/
export const BINDING_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-xtra_sign_embed_proof' : 'xtra_sign_embed_proof'

type Crm = Pick<FireberryProvider, 'isConfigured' | 'queryRecords'>
export type CrmPerson = { id: string; name: string; email: string | null }

/** The CRM object the panel writes its proof into. A small custom object of our own; its number differs per CRM account. */
export function handshakeObject(): number | null {
  const parsed = Number.parseInt(process.env.FIREBERRY_HANDSHAKE_OBJECT ?? '', 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

/** Where the CRM cannot be asked (a laptop, a test), the panel's word is taken. Never in production. */
const standIn = (crm: Crm) => process.env.NODE_ENV !== 'production' && !(crm.isConfigured() && handshakeObject())

export async function startHandshake(): Promise<{ nonce: string; objectType: number | null }> {
  const nonce = generateToken()
  const binding = generateToken()
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS)
  await getDb().insert(schema.embedHandshakes).values({ nonceHash: hashToken(nonce), bindingHash: hashToken(binding), expiresAt })
  ;(await cookies()).set(BINDING_COOKIE, binding, { httpOnly: true, secure: true, sameSite: 'none', partitioned: true, path: '/', expires: expiresAt })
  return { nonce, objectType: handshakeObject() }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Who the CRM says wrote the nonce. Asked a few times: a record the panel just created can take a moment to be readable. */
async function whoWrote(crm: Crm, objectType: number, nonce: string): Promise<CrmPerson | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await pause(500)
    const proof = await crm.queryRecords({ objectType, fields: ['name', 'createdby'], pageNumber: 1, pageSize: 2, query: `(name = '${nonce}')` })
    const createdBy = proof.rows.find((row) => row.name === nonce)?.createdby
    if (typeof createdBy !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(createdBy)) continue
    const people = await crm.queryRecords({ objectType: CRM_USER_OBJECT, fields: ['crmuserid', 'fullname', 'username'], pageNumber: 1, pageSize: 1, query: `(crmuserid = '${createdBy}')` })
    const person = people.rows[0]
    if (!person) return null
    // The CRM login name only: it is the identity the CRM itself checked. The contact email on a user's card is a field they may edit, and must not be able to point at someone else's account here.
    const email = typeof person.username === 'string' && person.username.includes('@') ? person.username : undefined
    return { id: createdBy.toUpperCase(), name: String(person.fullname ?? '').trim() || 'משתמש Fireberry', email: email?.trim().toLowerCase() ?? null }
  }
  return null
}

/** The one organisation the CRM key belongs to. Named explicitly once there is more than one. */
async function crmOrganization(): Promise<string | null> {
  if (process.env.FIREBERRY_SIGN_ORGANIZATION_ID) return process.env.FIREBERRY_SIGN_ORGANIZATION_ID
  const rows = await getDb().select({ id: schema.organizations.id }).from(schema.organizations).limit(2)
  return rows.length === 1 ? rows[0].id : null
}

/**
 * The XTRA Sign account of a CRM person: theirs if their email already has
 * one, otherwise a new plain one. A new account has no phone to log in with,
 * so it opens nothing but the CRM panel until an admin gives it one.
 */
async function accountFor(person: CrmPerson): Promise<{ id: string } | 'disabled' | null> {
  const db = getDb()
  const email = person.email ?? `fireberry-${person.id.toLowerCase()}@crm.invalid`
  // The CRM vouches for people of its own organisation only. Not knowing which organisation that is means nobody gets in.
  const organizationId = await crmOrganization()
  if (!organizationId) return null
  const mine = and(eq(schema.users.email, email), eq(schema.users.organizationId, organizationId))
  const [existing] = await db.select({ id: schema.users.id, disabledAt: schema.users.disabledAt }).from(schema.users).where(mine).limit(1)
  if (existing) return existing.disabledAt ? 'disabled' : { id: existing.id }
  const [made] = await db
    .insert(schema.users)
    .values({ organizationId, email, name: person.name, phone: `fireberry:${person.id}` })
    .onConflictDoNothing()
    .returning({ id: schema.users.id })
  if (made) return made
  // Two panels of the same person opening at once: the other one made the account.
  const [again] = await db.select({ id: schema.users.id }).from(schema.users).where(mine).limit(1)
  return again ?? null
}

export type HandshakeResult = { ok: true } | { ok: false; message: string }

export async function finishHandshake(nonce: unknown, claimed: { name?: unknown; email?: unknown } = {}, crm: Crm = new FireberryProvider()): Promise<HandshakeResult> {
  const refused = { ok: false as const, message: 'לא הצלחנו לזהות אתכם מול Fireberry. רעננו את העמוד ונסו שוב.' }
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) return refused
  const db = getDb()
  const store = await cookies()
  const binding = store.get(BINDING_COOKIE)?.value
  if (!binding) return refused
  store.delete(BINDING_COOKIE)
  const [mine] = await db
    .update(schema.embedHandshakes)
    .set({ consumedAt: new Date() })
    .where(and(eq(schema.embedHandshakes.nonceHash, hashToken(nonce)), eq(schema.embedHandshakes.bindingHash, hashToken(binding)), isNull(schema.embedHandshakes.consumedAt), gt(schema.embedHandshakes.expiresAt, new Date())))
    .returning({ id: schema.embedHandshakes.id })
  if (!mine) return refused

  let person: CrmPerson | null
  if (standIn(crm)) {
    const email = typeof claimed.email === 'string' && claimed.email.includes('@') ? claimed.email.trim().toLowerCase() : null
    person = { id: 'DEV', name: typeof claimed.name === 'string' && claimed.name.trim() ? claimed.name.trim().slice(0, 80) : 'בדיקה מקומית', email }
    log.info('embed handshake: stand-in (the CRM is not configured here)', { email })
  } else {
    const objectType = handshakeObject()
    if (!crm.isConfigured() || !objectType) return { ok: false, message: 'החיבור ל-Fireberry אינו מוגדר. פנו למנהל המערכת.' }
    person = await whoWrote(crm, objectType, nonce).catch((error) => {
      log.error('embed handshake: crm lookup failed', { error: String(error) })
      return null
    })
  }
  if (!person) return refused

  const account = await accountFor(person)
  if (account === 'disabled') return { ok: false, message: 'המשתמש שלכם ב-XTRA Sign מושבת. פנו למנהל המערכת.' }
  if (!account) return refused
  await createSession(account.id, 'embed')
  return { ok: true }
}
