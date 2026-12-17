import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'

const rendered: string[] = []
vi.mock('@/server/crm/html-to-pdf', () => ({
  renderDocumentToPdf: async (html: string) => {
    rendered.push(html)
    return Buffer.from('%PDF-1.7 test')
  },
}))

const { ensureForms, listForms, publicForm, signContract } = await import('../contracts')
const { archiveForm, createForm, discardDraft, formForEdit, previewPdf, publishForm, sampleSubmission, saveDraft } = await import('../forms')

const PNG = `data:image/png;base64,${Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(300)]).toString('base64')}`

const db = getDb()
let session: StaffSession
let supplierId: string
const slugOf = (link: string) => link.split('/c/')[1]

beforeAll(async () => {
  const [org] = await db.insert(schema.organizations).values({ name: `Forms ${crypto.randomUUID().slice(0, 8)}` }).returning({ id: schema.organizations.id })
  const email = `${crypto.randomUUID().slice(0, 8)}@xtra.test`
  const [u] = await db.insert(schema.users).values({ organizationId: org.id, email, name: 'תומר', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` }).returning({ id: schema.users.id })
  session = { userId: u.id, organizationId: org.id, email, name: 'תומר', isAdmin: true }
  supplierId = (await listForms(session))[0].id
})

describe('a new agreement', () => {
  it('starts as a draft nobody outside can open, and goes live on publish', async () => {
    expect(await createForm(session, { name: ' ' })).toMatchObject({ ok: false })
    const made = await createForm(session, { name: 'הצעת מחיר ללקוח' })
    if (!made.ok) throw new Error(made.message)
    expect(made.form).toMatchObject({ name: 'הצעת מחיר ללקוח', published: false, version: 1, definition: { title: 'הצעת מחיר ללקוח', askAgent: false } })
    expect(await publicForm(slugOf(made.form.link))).toBeNull()

    const published = await publishForm(session, made.form.id)
    expect(published).toMatchObject({ ok: true, form: { published: true, hasDraft: false, version: 1 } })
    expect((await publicForm(slugOf(made.form.link)))!.definition.title).toBe('הצעת מחיר ללקוח')
    expect((await listForms(session)).map((f) => f.name)).toEqual(['הסכם ספקים', 'הצעת מחיר ללקוח'])
  })

  it('is signed like any other once it is live, with the fields the editor added', async () => {
    const made = await createForm(session, { name: 'הסכם שיתוף פעולה' })
    if (!made.ok) throw new Error(made.message)
    const def = structuredClone(made.form.definition)
    const fields = def.steps[0].sections.find((x) => x.kind === 'fields')
    if (fields?.kind !== 'fields') throw new Error('no fields')
    fields.fields.push({ key: 'field1', label: 'תחום פעילות', type: 'text', required: true })
    def.document.push({ type: 'paragraph', text: 'תחום הפעילות: {{field1}}' })
    expect(await saveDraft(session, made.form.id, { definition: def })).toMatchObject({ ok: true })
    expect(await publishForm(session, made.form.id)).toMatchObject({ ok: true })

    const slug = slugOf(made.form.link)
    const live = (await publicForm(slug))!.definition
    const { values } = sampleSubmission(live)
    expect(await signContract(slug, { values: { ...values, field1: '' }, items: [], signature: PNG, agreed: true }, { ip: null, userAgent: null })).toMatchObject({ ok: false, step: 0, errors: { field1: 'שדה חובה' } })
    rendered.length = 0
    const signed = await signContract(slug, { values: { ...values, field1: 'אטרקציות' }, items: [], signature: PNG, agreed: true }, { ip: null, userAgent: null })
    expect(signed).toMatchObject({ ok: true })
    expect(rendered.at(-1)).toContain('תחום הפעילות: אטרקציות')
  })

  it('copies another agreement whole', async () => {
    const made = await createForm(session, { name: 'הסכם ספקים – מלונות', fromId: supplierId })
    if (!made.ok) throw new Error(made.message)
    expect(made.form.definition.steps.map((s) => s.id)).toEqual(['business', 'items', 'bank'])
    expect(made.form.definition).toMatchObject({ title: 'הסכם ספקים – מלונות', crm: 'supplier-quote' })
    expect(await createForm(session, { name: 'x', fromId: crypto.randomUUID() })).toMatchObject({ ok: false })
  })
})

describe('editing a live agreement', () => {
  it('keeps the live text until publish, then becomes a new version that code updates leave alone', async () => {
    const before = (await formForEdit(session, supplierId))!
    const edited = structuredClone(before.definition)
    edited.subtitle = 'נוסח מעודכן'
    edited.document.unshift({ type: 'heading', text: 'כותרת חדשה' })

    expect(await saveDraft(session, supplierId, { name: 'הסכם ספקים', definition: edited })).toMatchObject({ ok: true, form: { hasDraft: true, version: 1 } })
    expect((await publicForm(slugOf(before.link)))!.definition.subtitle).toBe(before.definition.subtitle)

    expect(await publishForm(session, supplierId)).toMatchObject({ ok: true, form: { hasDraft: false, version: 2 } })
    expect((await publicForm(slugOf(before.link)))!.definition.subtitle).toBe('נוסח מעודכן')
    await ensureForms(session.organizationId)
    expect((await formForEdit(session, supplierId))!).toMatchObject({ version: 2, definition: { subtitle: 'נוסח מעודכן' } })
  })

  it('refuses to publish what is incomplete, saving it all the same, and can throw a draft away', async () => {
    const form = (await formForEdit(session, supplierId))!
    const broken = structuredClone(form.definition)
    broken.document = broken.document.filter((b) => b.type !== 'signatures')
    expect(await saveDraft(session, supplierId, { definition: broken })).toMatchObject({ ok: true, form: { hasDraft: true } })
    const refused = await publishForm(session, supplierId)
    expect(refused).toMatchObject({ ok: false })
    expect(!refused.ok && refused.problems?.join(' ')).toContain('חתימות')
    expect(await discardDraft(session, supplierId)).toMatchObject({ ok: true, form: { hasDraft: false, version: 2 } })
    // Saving the live text back leaves no draft.
    expect(await saveDraft(session, supplierId, { definition: form.definition })).toMatchObject({ ok: true, form: { hasDraft: false } })
  })

  it('stores only what a definition may hold', async () => {
    const form = (await formForEdit(session, supplierId))!
    await saveDraft(session, supplierId, { definition: { ...form.definition, evil: '<script>alert(1)</script>', company: { ...form.definition.company, logo: '../../etc/passwd' } } })
    const [row] = await db.select().from(schema.contractForms).where(eq(schema.contractForms.id, supplierId))
    expect(row.draft).not.toHaveProperty('evil')
    expect(await publishForm(session, supplierId)).toMatchObject({ ok: false })
    await discardDraft(session, supplierId)
  })
})

describe('preview, archive and other organisations', () => {
  it('prints the draft with example details', async () => {
    rendered.length = 0
    expect(await previewPdf(session, supplierId)).toMatchObject({ ok: true })
    for (const text of ['עסק לדוגמה בע&quot;מ', '20% הנחה משווי השובר', '80 ₪', 'בנק הפועלים']) expect(rendered[0]).toContain(text)
  })

  it('is closed to another organisation, and an archived agreement stops opening', async () => {
    const [org] = await db.insert(schema.organizations).values({ name: 'זר 3' }).returning({ id: schema.organizations.id })
    const stranger = { ...session, organizationId: org.id }
    expect(await formForEdit(stranger, supplierId)).toBeNull()
    expect(await saveDraft(stranger, supplierId, { definition: {} })).toMatchObject({ ok: false })
    expect(await archiveForm(stranger, supplierId)).toBe(false)

    const made = await createForm(session, { name: 'למחיקה' })
    if (!made.ok) throw new Error(made.message)
    await publishForm(session, made.form.id)
    expect(await archiveForm(session, made.form.id)).toBe(true)
    expect(await publicForm(slugOf(made.form.link))).toBeNull()
    expect((await listForms(session)).some((f) => f.name === 'למחיקה')).toBe(false)
  })
})
