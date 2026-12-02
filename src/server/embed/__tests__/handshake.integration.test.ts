import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { embedAncestors, embedPanels, isPanelOrigin } from '@/lib/embed'
import { EMBED_COOKIE, SESSION_COOKIE, getSession, getStaff } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import { createUser, deleteUser } from '@/server/users/users'
import { BINDING_COOKIE, finishHandshake, issueDashboardPass, redeemDashboardPass, startHandshake } from '../handshake'

const cookieJar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined),
    set: (name: string, value: string) => void cookieJar.set(name, value),
    delete: (name: string) => void cookieJar.delete(name),
  }),
}))

const db = getDb()
const HANDSHAKE_OBJECT = 1042
const CRM_USER = 'AAAAAAAA-1111-2222-3333-444444444444'

/** A CRM that holds whatever "the panel" wrote, and knows its users. */
function fakeCrm(written: { nonce: string; by: string; editedBy?: string; id?: string }[], people: Record<string, { fullname: string; username: string }>, deleted: string[] = []) {
  return {
    isConfigured: () => true,
    deleteRecord: async (_type: number, id: string) => (deleted.push(id), true),
    queryRecords: async (input: { objectType: number; query?: string }) => {
      const wanted = /'([^']+)'/.exec(input.query ?? '')?.[1] ?? ''
      if (input.objectType === HANDSHAKE_OBJECT) return { rows: written.filter((w) => w.nonce === wanted).map((w) => ({ name: w.nonce, createdby: w.by, modifiedby: w.editedBy ?? w.by, [`customobject${HANDSHAKE_OBJECT}id`]: w.id ?? `rec-${w.nonce.slice(0, 6)}` })), isLastPage: true }
      const person = people[wanted]
      return { rows: person ? [{ crmuserid: wanted, ...person }] : [], isLastPage: true }
    },
  }
}

async function orgWithUser(email: string, disabled = false) {
  const [org] = await db.insert(schema.organizations).values({ name: `Embed ${crypto.randomUUID().slice(0, 8)}` }).returning({ id: schema.organizations.id })
  const [user] = await db.insert(schema.users).values({ organizationId: org.id, email, name: 'שירן', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, disabledAt: disabled ? new Date() : null }).returning({ id: schema.users.id })
  return { organizationId: org.id, userId: user.id }
}
const mail = () => `${crypto.randomUUID().slice(0, 8)}@xtra.test`

beforeEach(() => {
  cookieJar.clear()
  vi.stubEnv('FIREBERRY_HANDSHAKE_OBJECT', String(HANDSHAKE_OBJECT))
})
afterEach(() => vi.unstubAllEnvs())

describe('signing in because the CRM says who is signed in', () => {
  it('signs in the person the CRM says wrote the nonce, into a session only the embed surfaces honour', async () => {
    const email = mail()
    const { userId, organizationId } = await orgWithUser(email)
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', organizationId)
    const { nonce, objectType } = await startHandshake()
    expect(objectType).toBe(HANDSHAKE_OBJECT)

    const result = await finishHandshake(nonce, {}, fakeCrm([{ nonce, by: CRM_USER }], { [CRM_USER]: { fullname: 'שירן', username: email.toUpperCase() } }))
    expect(result).toEqual({ ok: true })
    expect(cookieJar.has(EMBED_COOKIE)).toBe(true)
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false)
    expect((await getStaff())?.userId).toBe(userId)
    // The dashboard does not take the CRM's cookie, even if it is presented under the dashboard's name.
    expect(await getSession()).toBeNull()
    cookieJar.set(SESSION_COOKIE, cookieJar.get(EMBED_COOKIE)!)
    expect(await getSession()).toBeNull()
  })

  it('refuses a nonce nobody wrote, a claim made from the browser, and a second use', async () => {
    const email = mail()
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', (await orgWithUser(email)).organizationId)
    const people = { [CRM_USER]: { fullname: 'שירן', username: email } }

    const unwritten = await startHandshake()
    // What the browser says about itself counts for nothing once the CRM can be asked.
    expect((await finishHandshake(unwritten.nonce, { email, name: 'שירן' }, fakeCrm([], people))).ok).toBe(false)
    expect(cookieJar.has(EMBED_COOKIE)).toBe(false)

    const used = await startHandshake()
    const crm = fakeCrm([{ nonce: used.nonce, by: CRM_USER }], people)
    expect((await finishHandshake(used.nonce, {}, crm)).ok).toBe(true)
    cookieJar.clear()
    expect((await finishHandshake(used.nonce, {}, crm)).ok).toBe(false)

    // Someone who read the nonce off the CRM record, in a browser of their own.
    const stolen = await startHandshake()
    cookieJar.clear()
    await startHandshake()
    expect((await finishHandshake(stolen.nonce, {}, fakeCrm([{ nonce: stolen.nonce, by: CRM_USER }], people))).ok).toBe(false)
    cookieJar.clear()
    expect((await finishHandshake('not-a-nonce', {}, crm)).ok).toBe(false)
    expect(cookieJar.has(EMBED_COOKIE)).toBe(false)
  }, 20_000)

  it('refuses an expired nonce and a disabled account', async () => {
    const email = mail()
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', (await orgWithUser(email, true)).organizationId)
    const people = { [CRM_USER]: { fullname: 'שירן', username: email } }
    const fresh = await startHandshake()
    const blocked = await finishHandshake(fresh.nonce, {}, fakeCrm([{ nonce: fresh.nonce, by: CRM_USER }], people))
    expect(blocked.ok).toBe(false)

    cookieJar.clear()
    const old = await startHandshake()
    await db.update(schema.embedHandshakes).set({ expiresAt: new Date(Date.now() - 1000) })
    expect((await finishHandshake(old.nonce, {}, fakeCrm([{ nonce: old.nonce, by: CRM_USER }], { [CRM_USER]: { fullname: 'x', username: mail() } }))).ok).toBe(false)
    expect(cookieJar.has(EMBED_COOKIE)).toBe(false)
  })

  it('gives a CRM person with no account a plain one that cannot log in to the dashboard', async () => {
    const { organizationId } = await orgWithUser(mail())
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', organizationId)
    const email = mail()
    const by = `BBBBBBBB-${crypto.randomUUID().slice(9).toUpperCase()}`
    const { nonce } = await startHandshake()
    expect((await finishHandshake(nonce, {}, fakeCrm([{ nonce, by }], { [by]: { fullname: 'בר שמיר', username: email } }))).ok).toBe(true)
    const [made] = await db.select().from(schema.users).where(eq(schema.users.email, email))
    expect(made).toMatchObject({ organizationId, name: 'בר שמיר', isAdmin: false, phone: `fireberry:${by}` })
    expect((await getStaff())?.userId).toBe(made.id)
  })
})

describe('more than one panel, and records that were tampered with', () => {
  it('signs in two panels of one page that start at the same moment', async () => {
    const email = mail()
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', (await orgWithUser(email)).organizationId)
    const a = await startHandshake()
    const b = await startHandshake()
    const crm = fakeCrm([{ nonce: a.nonce, by: CRM_USER }, { nonce: b.nonce, by: CRM_USER }], { [CRM_USER]: { fullname: 'שירן', username: email } })
    expect(await finishHandshake(a.nonce, {}, crm)).toEqual({ ok: true })
    expect(await finishHandshake(b.nonce, {}, crm)).toEqual({ ok: true })
    expect(cookieJar.has(BINDING_COOKIE)).toBe(true)
  })

  it('refuses a proof someone else edited, and deletes every proof it reads', async () => {
    const email = mail()
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', (await orgWithUser(email)).organizationId)
    const deleted: string[] = []
    const { nonce } = await startHandshake()
    // An old record of the victim's, renamed by someone else to a fresh nonce.
    const crm = fakeCrm([{ nonce, by: CRM_USER, editedBy: 'EEEEEEEE-0000-0000-0000-000000000000', id: 'old-record' }], { [CRM_USER]: { fullname: 'שירן', username: email } }, deleted)
    expect((await finishHandshake(nonce, {}, crm)).ok).toBe(false)
    expect(cookieJar.has(EMBED_COOKIE)).toBe(false)
    expect(deleted).toEqual(['old-record'])
  })

  it('says plainly when the browser keeps no cookie for us', async () => {
    const { nonce } = await startHandshake()
    cookieJar.clear()
    const result = await finishHandshake(nonce, {}, fakeCrm([], {}))
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.message).toMatch(/עוגיות/)
  })
})

describe('a person an admin deleted', () => {
  it('is not brought back by the CRM, until an admin adds them again', async () => {
    const adminEmail = mail()
    const { organizationId, userId } = await orgWithUser(adminEmail)
    await db.update(schema.users).set({ isAdmin: true }).where(eq(schema.users.id, userId))
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', organizationId)
    const admin = { userId, organizationId, email: adminEmail, name: 'מנהל', isAdmin: true }
    const email = mail()
    const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    // The welcome email is not sent here (log-only), which createUser reports; the account exists either way.
    await createUser({ session: admin, email, name: 'עוזבת', phone, role: 'user' })
    const [gone] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email))
    expect(await deleteUser({ session: admin, userId: gone.id })).toEqual({ ok: true })

    const people = { [CRM_USER]: { fullname: 'עוזבת', username: email } }
    const first = await startHandshake()
    const refused = await finishHandshake(first.nonce, {}, fakeCrm([{ nonce: first.nonce, by: CRM_USER }], people))
    expect(refused.ok ? '' : refused.message).toMatch(/נמחק/)
    expect(cookieJar.has(EMBED_COOKIE)).toBe(false)

    await createUser({ session: admin, email, name: 'חזרה', phone, role: 'user' })
    const second = await startHandshake()
    expect(await finishHandshake(second.nonce, {}, fakeCrm([{ nonce: second.nonce, by: CRM_USER }], people))).toEqual({ ok: true })
  })
})

describe('whose accounts the CRM may open', () => {
  it('never opens an account of another organisation, and opens nothing when its own organisation is unknown', async () => {
    const email = mail()
    await orgWithUser(email)
    const people = { [CRM_USER]: { fullname: 'מישהו', username: email } }

    // Several organisations and none named: fail closed.
    const unknown = await startHandshake()
    expect((await finishHandshake(unknown.nonce, {}, fakeCrm([{ nonce: unknown.nonce, by: CRM_USER }], people))).ok).toBe(false)

    // The CRM belongs to a different organisation than the account with that email.
    cookieJar.clear()
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', (await orgWithUser(mail())).organizationId)
    const foreign = await startHandshake()
    expect((await finishHandshake(foreign.nonce, {}, fakeCrm([{ nonce: foreign.nonce, by: CRM_USER }], people))).ok).toBe(false)
    expect(cookieJar.has(EMBED_COOKIE)).toBe(false)
  })
})

describe('who may frame the embed pages', () => {
  it('reads origins, and nothing else, from the setting', () => {
    expect(embedAncestors('https://apps.example.com/x, http://localhost:4600  nonsense')).toEqual(['https://apps.example.com', 'http://localhost:4600'])
    expect(embedAncestors('')).toEqual([])
    expect(embedAncestors(undefined)).toEqual([])
  })
})

describe('the supplier behind a CRM supplier card', () => {
  it('is brought over from the CRM once, from what the CRM says and not what the browser says', async () => {
    const { ensureSupplier, supplierByRecord } = await import('../supplier')
    const { organizationId, userId } = await orgWithUser(mail())
    vi.stubEnv('FIREBERRY_SIGN_ORGANIZATION_ID', organizationId)
    const session = { userId, organizationId, email: 'x@xtra.test', name: 'שירן', isAdmin: false }
    const ref = `CCCCCCCC-${crypto.randomUUID().slice(9).toUpperCase()}`
    let reads = 0
    const crm = { isConfigured: () => true, getRecord: async () => (reads++, { name: 'מלון נוף', pcfsystemfield100: 'אבי', pcfsystemfield104: '052-7654321', pcfsystemfield125: 'avi@hotel.test' }) }

    const first = await ensureSupplier(session, ref, { name: 'שם שהדפדפן המציא' }, crm)
    const second = await ensureSupplier(session, ref, {}, crm)
    expect(first).toEqual(second)
    expect(reads).toBe(1)
    expect(await supplierByRecord(session, ref)).toMatchObject({ name: 'מלון נוף', contactName: 'אבי', contactEmail: 'avi@hotel.test' })
    // The id in another letter case is the same supplier.
    expect((await supplierByRecord(session, ref.toLowerCase()))?.id).toBe(first.ok ? first.id : '')
    // Deleted here, opened again from the CRM card: it comes back instead of failing.
    await db.update(schema.companies).set({ deletedAt: new Date() }).where(eq(schema.companies.id, first.ok ? first.id : ''))
    expect(await ensureSupplier(session, ref, {}, crm)).toEqual(first)
    // Another organisation does not see it, and may not bring suppliers in from this CRM.
    const other = await orgWithUser(mail())
    expect(await supplierByRecord({ ...session, organizationId: other.organizationId }, ref)).toBeNull()
    expect((await ensureSupplier({ ...session, organizationId: other.organizationId }, ref, {}, crm)).ok).toBe(false)
    expect((await ensureSupplier(session, `DDDDDDDD-${crypto.randomUUID().slice(9).toUpperCase()}`, {}, { isConfigured: () => true, getRecord: async () => null })).ok).toBe(false)
  })

  it('answers only our own CRM components, whatever else the CRM hosts beside them', () => {
    const id = 'e1bcd966-09b8-4011-9dd2-e1d09e47b593'
    const panels = embedPanels(`${id}, nonsense`)
    const exact = embedAncestors('https://app.fireberry.com https://*.apps.fireberry.com http://localhost:4600')
    expect(panels).toEqual([id])
    expect(isPanelOrigin(`https://1-${id}.apps.fireberry.com`, exact, panels)).toBe(true)
    expect(isPanelOrigin(`https://27-${id}.apps.fireberry.com`, exact, panels)).toBe(true)
    expect(isPanelOrigin('http://localhost:4600', exact, panels)).toBe(true)
    // Another developer's app on the same CRM, the CRM's own page, and look-alikes.
    expect(isPanelOrigin('https://1-aaaaaaaa-09b8-4011-9dd2-e1d09e47b593.apps.fireberry.com', exact, panels)).toBe(false)
    expect(isPanelOrigin('https://app.fireberry.com', [], panels)).toBe(false)
    expect(isPanelOrigin('https://*.apps.fireberry.com', exact, panels)).toBe(false)
    expect(isPanelOrigin(`https://1-${id}.apps.fireberry.com.evil.test`, exact, panels)).toBe(false)
  })
})

describe('from the CRM to the full dashboard', () => {
  it('a pass signs the new tab in once, as the same person, and only while they are active', async () => {
    const { userId } = await orgWithUser(mail())
    const pass = await issueDashboardPass(userId)
    expect(await redeemDashboardPass(pass)).toBe(true)
    expect((await getSession())?.userId).toBe(userId)
    cookieJar.clear()
    expect(await redeemDashboardPass(pass)).toBe(false)
    expect(await redeemDashboardPass('made-up-pass-made-up-pass')).toBe(false)
    // A sign-in proof is not a pass, even with its nonce in hand.
    const { nonce } = await startHandshake()
    expect(await redeemDashboardPass(nonce)).toBe(false)

    // Signed in as someone else here: the pass does not replace them.
    const { userId: other } = await orgWithUser(mail())
    expect(await redeemDashboardPass(await issueDashboardPass(userId))).toBe(true)
    expect(await redeemDashboardPass(await issueDashboardPass(other))).toBe(false)
    expect((await getSession())?.userId).toBe(userId)
    cookieJar.clear()

    const later = await issueDashboardPass(userId)
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, userId))
    expect(await redeemDashboardPass(later)).toBe(false)
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false)
  })
})
