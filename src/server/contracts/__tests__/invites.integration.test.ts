import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import type { CrmClient } from '../crm'
import type { Providers } from '../notify'

vi.mock('@/server/crm/html-to-pdf', () => ({ renderDocumentToPdf: async () => Buffer.from('%PDF-1.7 test') }))

const { cancelInvite, createInvite, listTracking, previewInvite, publicInvite, remindInvite, runInviteReminders, signInvite, supplierPanel } = await import('../invites')

const db = getDb()
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(300)]).toString('base64')}`
const REF = 'AAAAAAAA-1111-2222-3333-444444444444'
const CARD = { name: 'מערות', pcfsystemfield109: 'מערות הקישור בע"מ', pcfvatid: '516000002', pcfstreet: 'הגפן 3', pcfcity: 'צפת', pcfsystemfield100: 'רוני', pcfsystemfield101: 'בן דוד', pcfsystemfield104: '052-7654321', pcfsystemfield103: 'roni@example.test', pcfsystemfield113: 'שוטף + 60', pcfsystemfield119: 'בנק לאומי', pcfsystemfield120: '800', pcfsystemfield121: 'מערות הקישור', pcfsystemfield122: '556677' }
const items = [{ id: 'a', kind: 'discount', name: 'גיפטקארד / תו כספי', details: '', listPrice: '', netPrice: '', discountPct: '15' }]

type Call = { op: string; objectType?: number; id?: string; fields?: Record<string, unknown> }
function fakeCrm(card: Record<string, unknown> | null = CARD) {
  const calls: Call[] = []
  let n = 0
  const crm = {
    isConfigured: () => true,
    getRecord: async () => card,
    queryRecords: async () => (calls.push({ op: 'query' }), { rows: [], isLastPage: true }),
    createRecord: async (objectType: number, fields: Record<string, unknown>) => (calls.push({ op: 'create', objectType, fields }), `id-${objectType}-${++n}`),
    updateRecord: async (objectType: number, id: string, fields: Record<string, unknown>) => (calls.push({ op: 'update', objectType, id, fields }), true),
    uploadFile: async (input: { target: { objectType: number; recordId: string } }) => (calls.push({ op: 'upload', objectType: input.target.objectType, id: input.target.recordId }), { ok: true }),
  } as unknown as CrmClient
  return { crm, calls }
}
function fakeProviders() {
  const sms: { to: string; text: string }[] = []
  const email: { to: string; subject: string }[] = []
  const providers = { sms: { send: async (m: never) => (sms.push(m), { ok: true }) }, email: { send: async (m: never) => (email.push(m), { ok: true }) } } as unknown as Providers
  return { providers, sms, email }
}

let session: StaffSession
beforeAll(async () => {
  const [org] = await db.insert(schema.organizations).values({ name: `Invites ${crypto.randomUUID().slice(0, 8)}` }).returning({ id: schema.organizations.id })
  const email = `${crypto.randomUUID().slice(0, 8)}@xtra.test`
  const [u] = await db.insert(schema.users).values({ organizationId: org.id, email, name: 'מיכל', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }).returning({ id: schema.users.id })
  session = { userId: u.id, organizationId: org.id, email, name: 'מיכל', isAdmin: false }
  process.env.FIREBERRY_SIGN_ORGANIZATION_ID = org.id
})
afterAll(() => {
  delete process.env.FIREBERRY_SIGN_ORGANIZATION_ID
})

const tokenOf = (link: string) => link.split('/c/i/')[1]
async function invite(f = fakeProviders(), crm = fakeCrm().crm) {
  const r = await createInvite(session, REF, { items, values: { paymentTerms: 'שוטף + 30' } }, { crm, providers: f.providers })
  if (!r.ok) throw new Error(r.message)
  return r
}

describe('the card panel', () => {
  it('fills the agreement from the CRM card', async () => {
    const panel = await supplierPanel(session, REF, fakeCrm().crm)
    if (!panel.ok) throw new Error(panel.message)
    expect(panel.values).toMatchObject({ businessName: 'מערות הקישור בע"מ', taxId: '516000002', city: 'צפת', contactName: 'רוני בן דוד', phone: '0527654321', email: 'roni@example.test', paymentTerms: 'שוטף + 60', bank: '10', branchNumber: '800', accountNumber: '556677' })
    expect(panel.prepareSteps.map((i) => panel.definition.steps[i].id)).toEqual(['items'])
  })

  it('refuses another organisation and an unreadable card', async () => {
    const [org] = await db.insert(schema.organizations).values({ name: 'זר' }).returning({ id: schema.organizations.id })
    expect(await supplierPanel({ ...session, organizationId: org.id }, REF, fakeCrm().crm)).toMatchObject({ ok: false })
    expect(await supplierPanel(session, REF, fakeCrm(null).crm)).toMatchObject({ ok: false })
  })
})

describe('sending the link', () => {
  it('needs the items, and a way to reach the supplier', async () => {
    const f = fakeProviders()
    expect(await createInvite(session, REF, { items: [] }, { crm: fakeCrm().crm, providers: f.providers })).toMatchObject({ ok: false })
    expect(await createInvite(session, REF, { items }, { crm: fakeCrm({ ...CARD, pcfsystemfield104: '', pcfsystemfield103: '' }).crm, providers: f.providers })).toMatchObject({ ok: false })
    expect(f.sms).toEqual([])
  })

  it('sends the link by SMS and email, and a newer link replaces the older', async () => {
    const f = fakeProviders()
    const first = await invite(f)
    expect(first.delivered).toBe(true)
    expect(f.sms[0]).toMatchObject({ to: '+972527654321' })
    expect(f.sms[0].text).toContain(first.link)
    expect(f.email[0].to).toBe('roni@example.test')
    const second = await invite(f)
    expect(await publicInvite(tokenOf(first.link))).toEqual({ state: 'cancelled' })
    expect(await publicInvite(tokenOf(second.link))).toMatchObject({ state: 'open', values: { paymentTerms: 'שוטף + 30' }, editableSteps: [0, 2] })
    expect(await publicInvite('x'.repeat(32))).toBeNull()
  })

  it('reminds while open, and not after cancelling', async () => {
    const f = fakeProviders()
    const r = await invite(f)
    expect(await remindInvite(session, r.id, f.providers)).toEqual({ ok: true })
    expect(f.sms.at(-1)!.text).toContain('תזכורת')
    const panel = await supplierPanel(session, REF, fakeCrm().crm)
    expect(panel.ok && panel.invites[0]).toMatchObject({ state: 'open', reminderCount: 1 })
    expect(await cancelInvite({ ...session, organizationId: crypto.randomUUID() }, r.id)).toBe(false)
    expect(await cancelInvite(session, r.id)).toBe(true)
    expect(await remindInvite(session, r.id, f.providers)).toMatchObject({ ok: false })
  })
})

describe('the preview before sending', () => {
  const ref = 'PREVIEW-CARD-1'
  const body = { items, values: { paymentTerms: 'שוטף + 30', city: 'לא מהכרטיס' } }

  it('shows what would be sent, and stores and sends nothing', async () => {
    const r = await previewInvite(session, ref, body, fakeCrm().crm)
    if (!r.ok) throw new Error(r.message)
    expect(r.preview).toMatchObject({ values: { paymentTerms: 'שוטף + 30', city: 'צפת' }, editableSteps: [0, 2], sentBy: 'מיכל', to: { name: 'רוני בן דוד', email: 'roni@example.test' } })
    expect(await db.select().from(schema.contractInvites).where(eq(schema.contractInvites.crmSupplierId, ref))).toEqual([])

    // The very same agreement and words go out on approval.
    const f = fakeProviders()
    const sent = await createInvite(session, ref, body, { crm: fakeCrm().crm, providers: f.providers })
    if (!sent.ok) throw new Error(sent.message)
    const { values, items: rows, sentBy } = r.preview
    expect(await publicInvite(tokenOf(sent.link))).toMatchObject({ state: 'open', values, items: rows, sentBy })
    expect(f.sms[0].text.split('/c/i/')[0]).toBe(r.preview.sms.split('/c/i/')[0])
  })

  it('refuses what sending would refuse', async () => {
    expect(await previewInvite(session, ref, { items: [] }, fakeCrm().crm)).toMatchObject({ ok: false })
    expect(await previewInvite(session, ref, body, fakeCrm({ ...CARD, pcfsystemfield104: '', pcfsystemfield103: '' }).crm)).toMatchObject({ ok: false })
  })

  it('starts a correction from what was sent', async () => {
    const panel = await supplierPanel(session, ref, fakeCrm().crm)
    expect(panel.ok && panel).toMatchObject({ values: { paymentTerms: 'שוטף + 30', city: 'צפת' }, items: [{ discountPct: '15' }] })
    const fresh = await supplierPanel(session, 'PREVIEW-CARD-2', fakeCrm().crm)
    expect(fresh.ok && fresh).toMatchObject({ values: { paymentTerms: 'שוטף + 60' }, items: [] })
    await db.delete(schema.contractInvites).where(eq(schema.contractInvites.crmSupplierId, ref))
  })
})

describe('automatic reminders', () => {
  // 2026-12-13 is a Sunday.
  const at = (iso: string) => new Date(iso)
  const sentOn = (id: string, iso: string) => db.update(schema.contractInvites).set({ createdAt: at(iso), lastRemindedAt: null, reminderCount: 0 }).where(eq(schema.contractInvites.id, id))
  const state = async (id: string) => (await db.select({ n: schema.contractInvites.reminderCount }).from(schema.contractInvites).where(eq(schema.contractInvites.id, id)))[0].n

  it('reminds after 3 days, every 3 days, 3 times, and never on a weekend', async () => {
    const f = fakeProviders()
    const r = await invite(f)
    await sentOn(r.id, '2026-12-13T14:00:00Z')
    f.sms.length = 0

    await runInviteReminders(at('2026-12-15T07:00:00Z'), f.providers) // Tuesday: 2 days
    expect(await state(r.id)).toBe(0)
    await runInviteReminders(at('2026-12-16T07:00:00Z'), f.providers) // Wednesday: 3 days
    await runInviteReminders(at('2026-12-16T07:05:00Z'), f.providers) // the same morning again
    expect(await state(r.id)).toBe(1)
    expect(f.sms).toHaveLength(1)
    expect(f.sms[0].text).toContain('תזכורת')

    await runInviteReminders(at('2026-12-19T07:00:00Z'), f.providers) // Saturday: due, but a weekend
    expect(await state(r.id)).toBe(1)
    await runInviteReminders(at('2026-12-20T07:00:00Z'), f.providers) // Sunday
    expect(await state(r.id)).toBe(2)
    await runInviteReminders(at('2026-12-23T07:00:00Z'), f.providers)
    expect(await state(r.id)).toBe(3)
    await runInviteReminders(at('2026-12-28T07:00:00Z'), f.providers) // the three are used up
    expect(await state(r.id)).toBe(3)
    expect(f.sms).toHaveLength(3)
  })

  it('leaves a signed or cancelled link alone, and a manual reminder restarts the 3 days', async () => {
    const f = fakeProviders()
    const r = await invite(f)
    await sentOn(r.id, '2026-12-13T14:00:00Z')
    await db.update(schema.contractInvites).set({ lastRemindedAt: at('2026-12-15T10:00:00Z'), reminderCount: 1 }).where(eq(schema.contractInvites.id, r.id))
    await runInviteReminders(at('2026-12-16T07:00:00Z'), f.providers) // a day after the manual one
    expect(await state(r.id)).toBe(1)
    await cancelInvite(session, r.id)
    f.sms.length = 0
    await runInviteReminders(at('2026-12-27T07:00:00Z'), f.providers)
    expect(f.sms).toEqual([])
  })
})

describe('signing through the link', () => {
  it('takes only the signer’s own steps from the browser, updates the same card and saves the quote', async () => {
    const r = await invite()
    const token = tokenOf(r.link)
    const f = fakeCrm()
    const body = { values: { city: 'חיפה', accountNumber: '998877', paymentTerms: 'מזומן', signerName: 'רוני בן דוד' }, items: [{ id: 'z', kind: 'discount', name: 'x', details: '', listPrice: '', netPrice: '', discountPct: '90' }], signature: PNG, agreed: true }
    expect(await signInvite(token, { ...body, agreed: false }, { ip: null, userAgent: null }, f.crm)).toMatchObject({ ok: false, reason: 'invalid' })
    const signed = await signInvite(token, body, { ip: '1.2.3.4', userAgent: 'phone' }, f.crm)
    expect(signed.ok).toBe(true)
    if (!signed.ok) return

    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.accessToken, signed.token))
    expect(row.values).toMatchObject({ city: 'חיפה', accountNumber: '998877', paymentTerms: 'שוטף + 30', taxId: '516000002' })
    expect((row.items as { discountPct: string }[]).map((i) => i.discountPct)).toEqual(['15'])
    expect(row).toMatchObject({ sentBy: session.userId, agentId: null, crmSupplierId: REF })
    expect(row.crmSavedAt).toBeInstanceOf(Date)

    // The card it was sent from is updated with what the supplier confirmed; no search, no second supplier.
    expect(f.calls.filter((c) => c.op === 'query' || (c.op === 'create' && c.objectType === 1000))).toEqual([])
    expect(f.calls.find((c) => c.op === 'update')).toMatchObject({ objectType: 1000, id: REF, fields: { pcfcity: 'חיפה', pcfsystemfield122: '998877', pcfstatus: 3 } })
    expect(f.calls.filter((c) => c.op === 'create').map((c) => c.objectType)).toEqual([13, 17])
    expect(f.calls.filter((c) => c.op === 'upload').map((c) => c.id)).toEqual(['id-13-1', REF])

    // The link is used up.
    expect(await publicInvite(token)).toMatchObject({ state: 'signed' })
    expect(await signInvite(token, body, { ip: null, userAgent: null }, f.crm)).toEqual({ ok: false, reason: 'closed' })
    const panel = await supplierPanel(session, REF, fakeCrm().crm)
    expect(panel.ok && panel.invites[0]).toMatchObject({ state: 'signed', contract: { crm: 'saved' } })
  })
})

describe('the list of everything', () => {
  it('shows signed agreements and waiting links together, to their own organisation only', async () => {
    const waiting = await invite()
    const all = await listTracking(session)
    expect(all.counts).toMatchObject({ open: 1, signed: 1 })
    expect(all.rows.find((r) => r.state === 'open')).toMatchObject({ key: waiting.id, businessName: 'מערות הקישור בע"מ', taxId: '516000002', by: 'מיכל', crmSupplierId: REF, contract: null })
    expect(all.rows.find((r) => r.state === 'signed')).toMatchObject({ by: 'מיכל', crmSupplierId: REF, invite: null, contract: { title: 'הסכם התקשרות עם XTRA' } })
    expect(all.rows.some((r) => r.state === 'cancelled')).toBe(true)

    expect((await listTracking(session, '', 'open')).rows.map((r) => r.key)).toEqual([waiting.id])
    expect((await listTracking(session, '516000002', 'signed')).rows).toHaveLength(1)
    expect((await listTracking(session, 'אין כזה')).rows).toEqual([])
    const [org] = await db.insert(schema.organizations).values({ name: 'זר 2' }).returning({ id: schema.organizations.id })
    expect((await listTracking({ ...session, organizationId: org.id })).rows).toEqual([])
  })
})
