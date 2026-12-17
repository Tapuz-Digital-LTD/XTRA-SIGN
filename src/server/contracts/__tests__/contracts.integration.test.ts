import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import { getStorage } from '@/server/storage/blob'

// Rendering needs Chrome; the document's HTML is what this suite checks, not the printer.
const rendered: string[] = []
vi.mock('@/server/crm/html-to-pdf', () => ({
  renderDocumentToPdf: async (html: string) => {
    rendered.push(html)
    return Buffer.from('%PDF-1.7 test')
  },
}))

const { archiveAgent, ensureForms, listAgents, listContracts, listForms, publicForm, saveAgent, signContract, signedPdf, signedView } = await import('../contracts')

const db = getDb()
// A real 1×1 PNG, padded past the "too small to be a signature" floor.
const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(300)]).toString('base64')}`

async function team(): Promise<StaffSession> {
  const [org] = await db.insert(schema.organizations).values({ name: `Contracts ${crypto.randomUUID().slice(0, 8)}` }).returning({ id: schema.organizations.id })
  const email = `${crypto.randomUUID().slice(0, 8)}@xtra.test`
  const [u] = await db.insert(schema.users).values({ organizationId: org.id, email, name: 'מיכל', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }).returning({ id: schema.users.id })
  return { userId: u.id, organizationId: org.id, email, name: 'מיכל', isAdmin: false }
}

const values = {
  businessName: 'פארק החבלים בע"מ',
  taxId: '515123456',
  address: 'האלון 12',
  city: 'ראש פינה',
  contactName: 'אורי',
  phone: '052-1234567',
  email: 'Ori@Example.test',
  paymentTerms: 'שוטף + 45',
  bank: '12',
  branchNumber: '725',
  accountNumber: '123456',
  accountName: 'פארק החבלים בע"מ',
  signerName: 'אורי שמש',
}
const items = [
  { id: 'a', kind: 'discount', name: 'גיפטקארד / תו כספי', details: '', listPrice: '', netPrice: '', discountPct: '20' },
  { id: 'b', kind: 'fixed', name: 'כניסה ליחיד', details: 'מסלול מלא', listPrice: '60', netPrice: '40', discountPct: '' },
]

let session: StaffSession
let slug: string
let agentId: string
beforeAll(async () => {
  session = await team()
  const forms = await listForms(session)
  slug = forms[0].link.split('/c/')[1]
  const saved = await saveAgent(session, null, { name: 'דנה כהן', mobile: '050-1111111', email: 'dana@xtra.test' })
  if (!saved.ok) throw new Error(saved.message)
  agentId = saved.id
})

describe('forms and agents', () => {
  it('seeds the supplier agreement once', async () => {
    await ensureForms(session.organizationId)
    const forms = await listForms(session)
    expect(forms.map((f) => f.name)).toEqual(['הסכם ספקים'])
    expect(forms[0].version).toBe(1)
  })

  it('brings a built-in agreement up to its current text as a new version', async () => {
    const other = await team()
    const [form] = await listForms(other)
    await db.update(schema.contractForms).set({ definition: { title: 'ישן', steps: [] } }).where(eq(schema.contractForms.id, form.id))
    await ensureForms(other.organizationId)
    await ensureForms(other.organizationId)
    const [row] = await db.select().from(schema.contractForms).where(eq(schema.contractForms.id, form.id))
    expect(row.version).toBe(2)
    expect((row.definition as { invite?: unknown }).invite).toEqual({ editableSteps: ['business', 'bank'] })
  })

  it('the public link lists the active agents only', async () => {
    const other = await saveAgent(session, null, { name: 'יוסי' })
    if (!other.ok) throw new Error(other.message)
    expect((await publicForm(slug))!.agents.map((a) => a.name)).toEqual(['דנה כהן', 'יוסי'])
    expect(await archiveAgent(session, other.id)).toBe(true)
    expect((await publicForm(slug))!.agents.map((a) => a.name)).toEqual(['דנה כהן'])
    expect((await listAgents(session.organizationId))[0].mobile).toBe('0501111111')
  })

  it('refuses a bad agent and another organisation editing ours', async () => {
    expect(await saveAgent(session, null, { name: 'x', email: 'nope' })).toEqual({ ok: false, message: 'כתובת המייל אינה תקינה' })
    const stranger = await team()
    expect(await saveAgent(stranger, agentId, { name: 'גנב' })).toEqual({ ok: false, message: 'הסוכן לא נמצא' })
    expect(await archiveAgent(stranger, agentId)).toBe(false)
  })
})

describe('signing', () => {
  it('refuses what is missing, and says which step', async () => {
    expect(await signContract(slug, { values, items, signature: PNG, agreed: true }, { ip: null, userAgent: null })).toMatchObject({ ok: false, reason: 'invalid', step: 0 })
    expect(await signContract(slug, { values: { ...values, bank: '' }, items, agentId, signature: PNG, agreed: true }, { ip: null, userAgent: null })).toMatchObject({ ok: false, step: 2, errors: { bank: 'שדה חובה' } })
    expect(await signContract(slug, { values, items, agentId, signature: 'data:image/png;base64,AAAA', agreed: true }, { ip: null, userAgent: null })).toMatchObject({ ok: false, step: 3 })
    expect(await signContract(slug, { values, items, agentId, signature: PNG }, { ip: null, userAgent: null })).toMatchObject({ ok: false, step: 3 })
    expect(await signContract('nope-nope', { values }, { ip: null, userAgent: null })).toEqual({ ok: false, reason: 'not_found' })
  })

  it('stores the agreement, its PDF and its signature, and opens them only by the signer link', async () => {
    rendered.length = 0
    const result = await signContract(slug, { values, items, agentId, signature: PNG, agreed: true }, { ip: '1.2.3.4', userAgent: 'tablet' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.accessToken, result.token))
    expect(row).toMatchObject({ businessName: 'פארק החבלים בע"מ', taxId: '515123456', email: 'ori@example.test', mobile: '+972521234567', signerName: 'אורי שמש', agentId, formVersion: 1 })
    expect((row.values as Record<string, string>).bankName).toBe('בנק הפועלים')
    expect((await getStorage().get(row.signatureKey)).length).toBeGreaterThan(200)
    expect(row.pdfKey.startsWith(`org/${session.organizationId}/contracts/${row.id}/`)).toBe(true)

    // The printed document: the business, both table rows, the payment term and the agent.
    const html = rendered[0]
    for (const text of ['פארק החבלים בע&quot;מ', '20% הנחה משווי השובר', '40 ₪', 'בתנאי תשלום שוטף + 45 יום', 'דנה כהן', 'בנק הפועלים']) expect(html).toContain(text)

    expect(await signedView(result.token)).toMatchObject({ businessName: 'פארק החבלים בע"מ', agentName: 'דנה כהן', mobile: '052-1234567' })
    expect((await signedPdf(result.token))!.pdf.toString()).toContain('%PDF')
    expect(await signedView('x'.repeat(32))).toBeNull()

    const listed = await listContracts(session, '515123')
    expect(listed.map((c) => c.businessName)).toEqual(['פארק החבלים בע"מ'])
    expect(await listContracts(await team())).toEqual([])
  })
})
