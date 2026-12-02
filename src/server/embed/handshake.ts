import { and, eq, gt, isNull } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { createSession, getSession } from '@/server/auth/session'
import { generateToken, hashToken } from '@/server/auth/tokens'
import { FireberryProvider } from '@/server/crm/fireberry'
import { crmOrganization } from '@/server/crm/organization'
import { getDb, schema } from '@/server/db'
import { log } from '@/server/log'
import { wasDeleted } from '@/server/users/users'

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

type Crm = Pick<FireberryProvider, 'isConfigured' | 'queryRecords'> & Partial<Pick<FireberryProvider, 'deleteRecord'>>
export type CrmPerson = { id: string; name: string; email: string | null }

/** The CRM object the panel writes its proof into. A small custom object of our own; its number differs per CRM account. */
export function handshakeObject(): number | null {
  const parsed = Number.parseInt(process.env.FIREBERRY_HANDSHAKE_OBJECT ?? '', 10)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

/** Where the CRM cannot be asked (a laptop, a test), the panel's word is taken. Never in production. */
const standIn = (crm: Crm) => process.env.NODE_ENV !== 'production' && !(crm.isConfigured() && handshakeObject())

/**
 * One binding secret per browser, shared by every panel it opens at once: a
 * record page can hold two of our panels, and if each minted its own secret
 * the second would overwrite the first's cookie and both sign-ins would fail.
 * An existing secret is reused and its life extended; it is never deleted on
 * use, only left to expire.
 */
export async function startHandshake(): Promise<{ nonce: string; objectType: number | null }> {
  const store = await cookies()
  const current = store.get(BINDING_COOKIE)?.value
  const binding = current && NONCE.test(current) ? current : generateToken()
  const nonce = generateToken()
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS)
  await getDb().insert(schema.embedHandshakes).values({ nonceHash: hashToken(nonce), bindingHash: hashToken(binding), expiresAt })
  store.set(BINDING_COOKIE, binding, { httpOnly: true, secure: true, sameSite: 'none', partitioned: true, path: '/', expires: expiresAt })
  return { nonce, objectType: handshakeObject() }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const GUID = /^[A-Za-z0-9-]{8,64}$/
type Why = 'no_record' | 'edited' | 'no_user'

/**
 * Who the CRM says wrote the nonce. Asked several times over a few seconds: a
 * record the panel has just created is not always readable at once.
 *
 * The record must still be exactly as its creator left it. Proof records stay
 * readable to other CRM users, so without this an old record could be renamed
 * to a fresh nonce and sign the renamer in as whoever created it originally.
 * Once read it is deleted, which also keeps the object from filling up.
 */
async function whoWrote(crm: Crm, objectType: number, nonce: string): Promise<CrmPerson | Why> {
  let why: Why = 'no_record'
  for (const wait of [0, 400, 700, 1000, 1500, 2000]) {
    if (wait) await pause(wait)
    const proof = await crm.queryRecords({ objectType, fields: ['name', 'createdby', 'modifiedby', `customobject${objectType}id`], pageNumber: 1, pageSize: 2, query: `(name = '${nonce}')` })
    const row = proof.rows.find((r) => r.name === nonce)
    const createdBy = row?.createdby
    if (typeof createdBy !== 'string' || !GUID.test(createdBy)) continue
    const recordId = row?.[`customobject${objectType}id`]
    if (typeof recordId === 'string' && crm.deleteRecord) await crm.deleteRecord(objectType, recordId).catch((error) => log.warn('embed handshake: proof not deleted', { error: String(error) }))
    // Fail closed: a proof that does not say who last touched it, or was touched by someone else, proves nothing.
    if (typeof row?.modifiedby !== 'string' || row.modifiedby.toUpperCase() !== createdBy.toUpperCase()) {
      why = 'edited'
      break
    }
    why = 'no_user'
    const people = await crm.queryRecords({ objectType: CRM_USER_OBJECT, fields: ['crmuserid', 'fullname', 'username'], pageNumber: 1, pageSize: 1, query: `(crmuserid = '${createdBy}')` })
    const person = people.rows[0]
    if (!person) break
    // The CRM login name only: it is the identity the CRM itself checked. The contact email on a user's card is a field they may edit, and must not be able to point at someone else's account here.
    const email = typeof person.username === 'string' && person.username.includes('@') ? person.username : undefined
    return { id: createdBy.toUpperCase(), name: String(person.fullname ?? '').trim() || 'משתמש Fireberry', email: email?.trim().toLowerCase() ?? null }
  }
  return why
}


/**
 * The XTRA Sign account of a CRM person: theirs if their email already has
 * one, otherwise a new plain one. A new account has no phone to log in with,
 * so it opens nothing but the CRM panel until an admin gives it one.
 */
async function accountFor(person: CrmPerson): Promise<{ id: string } | 'disabled' | 'deleted' | null> {
  const db = getDb()
  const email = person.email ?? `fireberry-${person.id.toLowerCase()}@crm.invalid`
  // The CRM vouches for people of its own organisation only. Not knowing which organisation that is means nobody gets in.
  const organizationId = await crmOrganization()
  if (!organizationId) return null
  const mine = and(eq(schema.users.email, email), eq(schema.users.organizationId, organizationId))
  const [existing] = await db.select({ id: schema.users.id, disabledAt: schema.users.disabledAt }).from(schema.users).where(mine).limit(1)
  if (existing) return existing.disabledAt ? 'disabled' : { id: existing.id }
  // An admin deleted this person: the CRM does not bring them back. Adding them again in XTRA Sign does.
  if (await wasDeleted(organizationId, email)) return 'deleted'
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

export const COOKIES_BLOCKED = 'הדפדפן הזה חוסם את XTRA Sign בתוך Fireberry (עוגיות של צד שלישי). פנו למנהל המערכת כדי להתיר את xtra-sign.vercel.app בהגדרות הדפדפן.'

export type HandshakeResult = { ok: true } | { ok: false; message: string }

export async function finishHandshake(nonce: unknown, claimed: { name?: unknown; email?: unknown } = {}, crm: Crm = new FireberryProvider()): Promise<HandshakeResult> {
  // Every refusal says why in the log: the person on the other side only ever sees one sentence.
  const refuse = (reason: string, extra: Record<string, unknown> = {}) => {
    log.warn('embed handshake refused', { reason, ...extra })
    return { ok: false as const, message: 'לא הצלחנו לזהות אתכם מול Fireberry. נסו שוב בעוד רגע.' }
  }
  if (typeof nonce !== 'string' || !NONCE.test(nonce)) return refuse('bad_nonce')
  const db = getDb()
  const binding = (await cookies()).get(BINDING_COOKIE)?.value
  // No cookie at all: the browser keeps no cookies for us inside the CRM. Said as it is, because refreshing will not help.
  if (!binding) {
    log.warn('embed handshake refused', { reason: 'no_binding_cookie' })
    return { ok: false, message: COOKIES_BLOCKED }
  }
  const [mine] = await db
    .update(schema.embedHandshakes)
    .set({ consumedAt: new Date() })
    .where(and(eq(schema.embedHandshakes.nonceHash, hashToken(nonce)), eq(schema.embedHandshakes.bindingHash, hashToken(binding)), isNull(schema.embedHandshakes.consumedAt), gt(schema.embedHandshakes.expiresAt, new Date())))
    .returning({ id: schema.embedHandshakes.id })
  if (!mine) return refuse('nonce_unknown_expired_or_used')

  let person: CrmPerson | Why
  if (standIn(crm)) {
    const email = typeof claimed.email === 'string' && claimed.email.includes('@') ? claimed.email.trim().toLowerCase() : null
    person = { id: 'DEV', name: typeof claimed.name === 'string' && claimed.name.trim() ? claimed.name.trim().slice(0, 80) : 'בדיקה מקומית', email }
    log.info('embed handshake: stand-in (the CRM is not configured here)', { email })
  } else {
    const objectType = handshakeObject()
    if (!crm.isConfigured() || !objectType) return { ok: false, message: 'החיבור ל-Fireberry אינו מוגדר. פנו למנהל המערכת.' }
    person = await whoWrote(crm, objectType, nonce).catch((error) => {
      log.error('embed handshake: crm lookup failed', { error: String(error) })
      return 'no_record' as const
    })
  }
  if (typeof person === 'string') return refuse(person)

  const account = await accountFor(person)
  if (account === 'disabled') return { ok: false, message: 'המשתמש שלכם ב-XTRA Sign מושבת. פנו למנהל המערכת.' }
  if (account === 'deleted') return { ok: false, message: 'המשתמש שלכם נמחק מ-XTRA Sign. פנו למנהל המערכת כדי להוסיף אותו מחדש.' }
  if (!account) return refuse('no_account', { crmUser: person.id })
  await createSession(account.id, 'embed')
  return { ok: true }
}

// ── from the CRM to the full dashboard ─────────────────────────────────────

const PASS_TTL_MS = 60 * 1000
const PASS_PREFIX = 'user:'

/**
 * A one-time pass from the CRM panel to the full dashboard in its own tab.
 *
 * Inside the CRM the person is signed in by the panel's own session, which a
 * new tab cannot see (it lives only inside the CRM's frame). So the panel asks
 * for a pass — one use, one minute, kept only as a hash — and the new tab
 * trades it for an ordinary dashboard session. Stored with the sign-in
 * proofs: same shape, a different prefix, never accepted as the other.
 */
export async function issueDashboardPass(userId: string): Promise<string> {
  const token = generateToken()
  await getDb().insert(schema.embedHandshakes).values({ nonceHash: hashToken(`pass:${token}`), bindingHash: `${PASS_PREFIX}${userId}`, expiresAt: new Date(Date.now() + PASS_TTL_MS) })
  return token
}

export async function redeemDashboardPass(token: unknown): Promise<boolean> {
  if (typeof token !== 'string' || !NONCE.test(token)) return false
  const db = getDb()
  const [row] = await db
    .update(schema.embedHandshakes)
    .set({ consumedAt: new Date() })
    .where(and(eq(schema.embedHandshakes.nonceHash, hashToken(`pass:${token}`)), isNull(schema.embedHandshakes.consumedAt), gt(schema.embedHandshakes.expiresAt, new Date())))
    .returning({ binding: schema.embedHandshakes.bindingHash })
  if (!row?.binding.startsWith(PASS_PREFIX)) return false
  const userId = row.binding.slice(PASS_PREFIX.length)
  const [user] = await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, userId), isNull(schema.users.disabledAt))).limit(1)
  if (!user) return false
  // Never replaces someone else's sign-in in this browser: a pass someone sent you must not log you in as them.
  const current = await getSession()
  if (current) return current.userId === user.id
  await createSession(user.id, 'web')
  return true
}
