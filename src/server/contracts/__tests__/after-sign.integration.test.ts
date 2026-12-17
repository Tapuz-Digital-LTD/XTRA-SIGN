import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import type { CrmClient } from '../crm'
import type { Providers } from '../notify'

vi.mock('@/server/crm/html-to-pdf', () => ({ renderDocumentToPdf: async () => Buffer.from('%PDF-1.7 test') }))

const { listForms, saveAgent, signContract, contractIdForAgent, contractStatus, runContractAction } = await import('../contracts')
const { notifySigned, resendToSigner, sendToOffice, officeEmail, saveOfficeEmail, DEFAULT_OFFICE_EMAIL } = await import('../notify')
const { saveContractToCrm } = await import('../crm')

const db = getDb()
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(300)]).toString('base64')}`
const values = {
  businessName: 'מערות הבדיקה בע"מ', taxId: '516000001', address: 'הגפן 3', city: 'צפת', contactName: 'רוני בן דוד', phone: '052-7654321', email: 'roni@example.test',
  paymentTerms: 'שוטף + 45', bank: '12', branchNumber: '725', accountNumber: '123456', accountName: 'מערות הבדיקה בע"מ', signerName: 'רוני בן דוד',
}
const items = [
  { id: 'a', kind: 'discount', name: 'גיפטקארד / תו כספי', details: '', listPrice: '', netPrice: '', discountPct: '15' },
  { id: 'b', kind: 'fixed', name: 'סיור מודרך', details: 'שעה', listPrice: '80', netPrice: '55', discountPct: '' },
]

type Sent = { to: string; text?: string; subject?: string; attachments?: { name: string }[] }
function fakeProviders(fail = false) {
  const sms: Sent[] = []
  const email: Sent[] = []
  const providers: Providers = {
    sms: { send: async (m) => (sms.push(m as Sent), fail ? { ok: false, error: 'down' } : { ok: true }) },
    email: { send: async (m) => (email.push(m as Sent), fail ? { ok: false, error: 'down' } : { ok: true }) },
  } as Providers
  return { providers, sms, email }
}

let session: StaffSession
let slug: string
let agentId: string
async function signed() {
  const r = await signContract(slug, { values, items, agentId, signature: PNG, agreed: true }, { ip: null, userAgent: null })
  if (!r.ok) throw new Error('sign failed')
  const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.accessToken, r.token))
  // Signing already tried the real providers (nothing is configured in tests); start each case clean.
  await db.update(schema.contracts).set({ messages: [] }).where(eq(schema.contracts.id, row.id))
  return { ...r, id: row.id }
}

beforeAll(async () => {
  const [org] = await db.insert(schema.organizations).values({ name: `After ${crypto.randomUUID().slice(0, 8)}` }).returning({ id: schema.organizations.id })
  const [u] = await db.insert(schema.users).values({ organizationId: org.id, email: `${crypto.randomUUID().slice(0, 8)}@xtra.test`, name: 'מיכל', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }).returning({ id: schema.users.id })
  session = { userId: u.id, organizationId: org.id, email: 'm@xtra.test', name: 'מיכל', isAdmin: false }
  slug = (await listForms(session))[0].link.split('/c/')[1]
  const a = await saveAgent(session, null, { name: 'דנה כהן', mobile: '050-1111111', email: 'dana@xtra.test', crmUserId: '11111111-2222-3333-4444-555555555555' })
  if (!a.ok) throw new Error(a.message)
  agentId = a.id
})

describe('the agent key', () => {
  it('opens the actions of its own agreement only', async () => {
    const one = await signed()
    const two = await signed()
    expect(await contractIdForAgent(one.token, one.agentKey)).toBe(one.id)
    expect(await contractIdForAgent(one.token, two.agentKey)).toBeNull()
    expect(await contractIdForAgent(one.token, undefined)).toBeNull()
    expect(await contractIdForAgent('short', one.agentKey)).toBeNull()
  })

  it('stops working a day after the signing', async () => {
    const one = await signed()
    expect(await contractIdForAgent(one.token, one.agentKey, new Date(Date.now() + 23 * 3600_000))).toBe(one.id)
    expect(await contractIdForAgent(one.token, one.agentKey, new Date(Date.now() + 25 * 3600_000))).toBeNull()
  })

  it('sends from the device only to the office and the agent, and only a few times', async () => {
    const one = await signed()
    const refused = await runContractAction(one.id, 'office', { email: 'someone@elsewhere.test' }, 'device')
    expect(refused).toMatchObject({ ok: false })
    expect(!refused.ok && refused.message).toContain('רק לכתובות של המשרד')
    expect((await contractStatus(one.id))!.messages).toEqual([])
    // The office's own domain and the agent's address pass the device rule (the send itself has no provider in tests).
    for (const email of [DEFAULT_OFFICE_EMAIL, `accounts@${DEFAULT_OFFICE_EMAIL.split('@')[1]}`, 'dana@xtra.test']) {
      const r = await runContractAction(one.id, 'office', { email }, 'device')
      expect(r.ok ? '' : r.message).not.toContain('רק לכתובות של המשרד')
    }
    // Staff, signed in, may send anywhere.
    const staff = await runContractAction(one.id, 'office', { email: 'someone@elsewhere.test' })
    expect(staff.ok ? '' : staff.message).not.toContain('רק לכתובות של המשרד')

    // Five sends per agreement, however the requests arrive: fired together, only the free slots are taken.
    const [row] = await db.select({ used: schema.contracts.deviceOfficeSends }).from(schema.contracts).where(eq(schema.contracts.id, one.id))
    expect(row.used).toBe(3)
    const burst = await Promise.all(Array.from({ length: 6 }, () => runContractAction(one.id, 'office', { email: DEFAULT_OFFICE_EMAIL }, 'device')))
    expect(burst.filter((r) => !r.ok && r.message.includes('מספר השליחות'))).toHaveLength(4)
    const [after] = await db.select({ used: schema.contracts.deviceOfficeSends }).from(schema.contracts).where(eq(schema.contracts.id, one.id))
    expect(after.used).toBe(5)
  })
})

describe('notifications', () => {
  it('sends the signer the PDF by email and the link by SMS, and tells the agent', async () => {
    const c = await signed()
    const f = fakeProviders()
    await notifySigned(c.id, f.providers)
    expect(f.email.map((m) => m.to)).toEqual(['roni@example.test', 'dana@xtra.test'])
    expect(f.email[0].attachments?.[0].name).toBe('הסכם התקשרות עם XTRA - מערות הבדיקה בעמ.pdf')
    expect(f.email[1].attachments).toBeUndefined()
    expect(f.sms.map((m) => m.to)).toEqual(['+972527654321', '+972501111111'])
    expect(f.sms[0].text).toContain(`/c/signed/${c.token}`)
    const status = await contractStatus(c.id)
    expect(status!.messages.map((m) => [m.kind, m.channel, m.ok])).toEqual([['signer', 'email', true], ['signer', 'sms', true], ['agent', 'email', true], ['agent', 'sms', true]])
  })

  it('records a failed send instead of throwing', async () => {
    const c = await signed()
    await notifySigned(c.id, fakeProviders(true).providers)
    const status = await contractStatus(c.id)
    expect(status!.messages.every((m) => !m.ok && m.error === 'down')).toBe(true)
  })

  it('resends to the signer and sends to any office address', async () => {
    const c = await signed()
    const f = fakeProviders()
    expect(await resendToSigner(c.id, f.providers)).toMatchObject({ ok: true })
    expect(await sendToOffice(c.id, 'not-an-email', f.providers)).toMatchObject({ ok: false })
    expect(await sendToOffice(c.id, ' Office@Example.test ', f.providers)).toMatchObject({ ok: true })
    expect(f.email.at(-1)).toMatchObject({ to: 'office@example.test' })
    expect(f.email.at(-1)!.attachments).toHaveLength(1)
  })

  it('keeps the office default per organisation', async () => {
    expect(await officeEmail(session.organizationId)).toBe(DEFAULT_OFFICE_EMAIL)
    expect(await saveOfficeEmail(session.organizationId, 'nope')).toMatchObject({ ok: false })
    expect(await saveOfficeEmail(session.organizationId, 'desk@example.test')).toEqual({ ok: true })
    expect(await officeEmail(session.organizationId)).toBe('desk@example.test')
  })
})

type Call = { op: string; objectType?: number; id?: string; fields?: Record<string, unknown>; idField?: string }
function fakeCrm(opts: { existing?: Record<string, unknown>; failUploadOnce?: boolean } = {}) {
  const calls: Call[] = []
  let n = 0
  let failUpload = opts.failUploadOnce ?? false
  const crm: CrmClient = {
    isConfigured: () => true,
    queryRecords: async (q) => (calls.push({ op: 'query', objectType: q.objectType, fields: { query: q.query } }), { rows: opts.existing ? [opts.existing] : [], isLastPage: true }),
    createRecord: async (objectType, fields, idField) => (calls.push({ op: 'create', objectType, fields, idField }), `id-${objectType}-${++n}`),
    updateRecord: async (objectType, id, fields) => (calls.push({ op: 'update', objectType, id, fields }), true),
    getRecord: async () => null,
    uploadFile: async (input) => {
      calls.push({ op: 'upload', objectType: input.target.objectType, id: input.target.recordId })
      if (failUpload) return ((failUpload = false), { ok: false, message: 'boom' })
      return { ok: true } as Awaited<ReturnType<CrmClient['uploadFile']>>
    },
  } as CrmClient
  return { crm, calls }
}

describe('save to Fireberry', () => {
  afterEach(() => {
    delete process.env.FIREBERRY_SIGN_ORGANIZATION_ID
  })

  it('refuses an organisation that is not the CRM one', async () => {
    const c = await signed()
    process.env.FIREBERRY_SIGN_ORGANIZATION_ID = crypto.randomUUID()
    const f = fakeCrm()
    expect(await saveContractToCrm(c.id, f.crm)).toMatchObject({ ok: false })
    expect(f.calls).toEqual([])
  })

  it('creates a new supplier owned by the agent, an approved supplier quote with its lines, and attaches the PDF twice', async () => {
    const c = await signed()
    process.env.FIREBERRY_SIGN_ORGANIZATION_ID = session.organizationId
    const f = fakeCrm()
    const r = await saveContractToCrm(c.id, f.crm)
    expect(r).toMatchObject({ ok: true, createdSupplier: true })
    expect(f.calls[0].fields!.query).toBe("(pcfvatid = '516000001')")
    const [supplier, quote, line1, line2] = f.calls.filter((x) => x.op === 'create')
    expect(supplier).toMatchObject({ objectType: 1000, fields: { name: 'מערות הבדיקה בע"מ', pcfvatid: '516000001', pcfstatus: 3, ownerid: '11111111-2222-3333-4444-555555555555', pcfsystemfield100: 'רוני', pcfsystemfield101: 'בן דוד', pcfsystemfield114: '15', pcfsystemfield119: 'בנק הפועלים' } })
    expect(quote).toMatchObject({ objectType: 13, idField: 'crmorderid', fields: { pcfsuppliers: 'id-1000-1', pcfsystemfield113: 2, statuscode: 4, taxincludecode: 2 } })
    expect(line1).toMatchObject({ objectType: 17, fields: { crmorderid: 'id-13-2', productid: '61CB189D-A390-4F82-885B-99FC9263BBC2', description: '15%', pcfcurrency: '%', itemorder: 1 } })
    expect(line2).toMatchObject({ objectType: 17, fields: { productid: 'AE488574-9BCE-4A7C-A8F6-41A987CFE006', productname: 'סיור מודרך', itemprice: 80, pcfsystemfield104: 55, pcfcurrency: '₪', itemorder: 2 } })
    expect(f.calls.filter((x) => x.op === 'upload').map((x) => [x.objectType, x.id])).toEqual([[13, 'id-13-2'], [1000, 'id-1000-1']])
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, c.id))
    expect(row).toMatchObject({ crmSupplierId: 'id-1000-1', crmQuoteId: 'id-13-2', crmError: null })
    expect(row.crmSavedAt).toBeInstanceOf(Date)
  })

  it('fills only the empty fields of an existing supplier', async () => {
    const c = await signed()
    process.env.FIREBERRY_SIGN_ORGANIZATION_ID = session.organizationId
    const f = fakeCrm({ existing: { customobject1000id: 'sup-9', name: 'שם קיים', pcfcity: '', pcfsystemfield103: 'old@example.test' } })
    expect(await saveContractToCrm(c.id, f.crm)).toMatchObject({ ok: true, createdSupplier: false, supplierId: 'sup-9' })
    const update = f.calls.find((x) => x.op === 'update')!
    expect(update).toMatchObject({ objectType: 1000, id: 'sup-9' })
    expect(update.fields).toMatchObject({ pcfcity: 'צפת', pcfstatus: 3 })
    expect(update.fields).not.toHaveProperty('name')
    expect(update.fields).not.toHaveProperty('pcfsystemfield103')
    expect(f.calls.filter((x) => x.op === 'create' && x.objectType === 1000)).toEqual([])
  })

  it('resumes after a failure without creating anything twice', async () => {
    const c = await signed()
    process.env.FIREBERRY_SIGN_ORGANIZATION_ID = session.organizationId
    const f = fakeCrm({ failUploadOnce: true })
    expect(await saveContractToCrm(c.id, f.crm)).toMatchObject({ ok: false })
    expect((await contractStatus(c.id))!.crm.error).toBe('boom')
    expect(await saveContractToCrm(c.id, f.crm)).toMatchObject({ ok: true })
    expect(f.calls.filter((x) => x.op === 'create').map((x) => x.objectType)).toEqual([1000, 13, 17, 17])
    expect(f.calls.filter((x) => x.op === 'upload').map((x) => x.objectType)).toEqual([13, 13, 1000])
    expect((await contractStatus(c.id))!.crm.error).toBeNull()
  })
})
