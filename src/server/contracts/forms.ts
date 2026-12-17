import { and, eq, isNull } from 'drizzle-orm'
import { BANKS, itemsOf, type ContractDefinition, type ContractValues, type FieldDef, type FieldRole, type ItemRow } from '@/lib/contracts/definition'
import { blankDefinition, definitionProblems, normalizeDefinition } from '@/lib/contracts/definition-check'
import { SUPPLIER_AGREEMENT } from '@/lib/contracts/supplier-agreement'
import { cleanSubmission } from '@/lib/contracts/validate'
import type { StaffSession } from '@/server/auth/session'
import { generateToken } from '@/server/auth/tokens'
import { getDb, schema } from '@/server/db'
import { log } from '@/server/log'
import { canonical, ensureForms, formLink } from './contracts'
import { renderContractPdf } from './document'

/**
 * The agreement editor's back end. An agreement's live text is `definition`;
 * the editor saves to `draft`, which nobody outside sees, and publishing makes
 * the draft the live text as a new version. Agreements already signed keep the
 * copy they were signed with. A new agreement is not live until its first
 * publish.
 */

type Row = typeof schema.contractForms.$inferSelect
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function formRow(session: StaffSession, id: string): Promise<Row | null> {
  if (!UUID.test(id)) return null
  const [row] = await getDb()
    .select()
    .from(schema.contractForms)
    .where(and(eq(schema.contractForms.id, id), eq(schema.contractForms.organizationId, session.organizationId), isNull(schema.contractForms.archivedAt)))
    .limit(1)
  return row ?? null
}

export type EditableForm = {
  id: string
  name: string
  link: string
  version: number
  published: boolean
  hasDraft: boolean
  /** What the editor opens: the draft when there is one, else the live text. */
  definition: ContractDefinition
}

const editable = (row: Row): EditableForm => ({
  id: row.id,
  name: row.name,
  link: formLink(row.slug),
  version: row.version,
  published: row.publishedAt !== null,
  hasDraft: row.draft !== null,
  definition: normalizeDefinition(row.draft ?? row.definition),
})

export async function formForEdit(session: StaffSession, id: string): Promise<EditableForm | null> {
  const row = await formRow(session, id)
  return row ? editable(row) : null
}

const cleanName = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 80) : '')

export type FormResult = { ok: true; form: EditableForm } | { ok: false; message: string; problems?: string[] }

/** A new agreement: a copy of an existing one, or the short starter. Not live until published. */
export async function createForm(session: StaffSession, input: { name?: unknown; fromId?: unknown }): Promise<FormResult> {
  const name = cleanName(input.name)
  if (!name) return { ok: false, message: 'תנו להסכם שם.' }
  await ensureForms(session.organizationId)
  let definition: ContractDefinition
  if (typeof input.fromId === 'string' && input.fromId) {
    const source = await formRow(session, input.fromId)
    if (!source) return { ok: false, message: 'ההסכם להעתקה לא נמצא.' }
    definition = normalizeDefinition(source.draft ?? source.definition)
  } else {
    definition = blankDefinition(SUPPLIER_AGREEMENT.company)
  }
  definition = { ...definition, title: name }
  const [row] = await getDb()
    .insert(schema.contractForms)
    .values({ organizationId: session.organizationId, slug: generateToken(9), name, definition, draft: definition })
    .returning()
  log.info('contract form created', { formId: row.id, organizationId: session.organizationId, copiedFrom: typeof input.fromId === 'string' ? input.fromId : null })
  return { ok: true, form: editable(row) }
}

/** "Save": keeps the work, changes nothing anyone outside sees. An unfinished agreement may be saved. */
export async function saveDraft(session: StaffSession, id: string, input: { name?: unknown; definition?: unknown }): Promise<FormResult> {
  const row = await formRow(session, id)
  if (!row) return { ok: false, message: 'ההסכם לא נמצא.' }
  const name = cleanName(input.name) || row.name
  const draft = normalizeDefinition(input.definition)
  // Saving the live text back unchanged leaves no draft behind.
  const same = row.publishedAt !== null && canonical(draft) === canonical(normalizeDefinition(row.definition))
  const [saved] = await getDb()
    .update(schema.contractForms)
    .set({ name, draft: same ? null : draft, updatedAt: new Date() })
    .where(eq(schema.contractForms.id, row.id))
    .returning()
  return { ok: true, form: editable(saved) }
}

/** "Publish": the draft becomes the live text, as a new version. Refused while anything is missing. */
export async function publishForm(session: StaffSession, id: string): Promise<FormResult> {
  const row = await formRow(session, id)
  if (!row) return { ok: false, message: 'ההסכם לא נמצא.' }
  if (!row.draft && row.publishedAt) return { ok: true, form: editable(row) }
  const definition = normalizeDefinition(row.draft ?? row.definition)
  const problems = definitionProblems(definition)
  if (problems.length) return { ok: false, message: 'אי אפשר לפרסם לפני שמתקנים את מה שחסר.', problems }
  const now = new Date()
  const [saved] = await getDb()
    .update(schema.contractForms)
    .set({ definition, draft: null, version: row.publishedAt ? row.version + 1 : row.version, publishedAt: row.publishedAt ?? now, editedAt: now, updatedAt: now })
    // Two people publishing at once: one version, not two.
    .where(and(eq(schema.contractForms.id, row.id), eq(schema.contractForms.version, row.version)))
    .returning()
  if (!saved) return { ok: false, message: 'ההסכם השתנה בינתיים. רעננו את העמוד ונסו שוב.' }
  log.info('contract form published', { formId: row.id, version: saved.version, by: session.userId })
  return { ok: true, form: editable(saved) }
}

/** Throws the unpublished edits away. An agreement never published has nothing to go back to. */
export async function discardDraft(session: StaffSession, id: string): Promise<FormResult> {
  const row = await formRow(session, id)
  if (!row) return { ok: false, message: 'ההסכם לא נמצא.' }
  if (!row.publishedAt) return { ok: false, message: 'ההסכם עוד לא פורסם, אז אין נוסח לחזור אליו.' }
  const [saved] = await getDb().update(schema.contractForms).set({ draft: null, updatedAt: new Date() }).where(eq(schema.contractForms.id, row.id)).returning()
  return { ok: true, form: editable(saved) }
}

/** Out of the lists; its link stops opening. Agreements signed with it stay. */
export async function archiveForm(session: StaffSession, id: string): Promise<boolean> {
  const row = await formRow(session, id)
  if (!row) return false
  await getDb().update(schema.contractForms).set({ archivedAt: new Date() }).where(eq(schema.contractForms.id, row.id))
  log.info('contract form archived', { formId: row.id, by: session.userId })
  return true
}

// ── preview ──────────────────────────────────────────────────────────────

const SAMPLE_BY_ROLE: Partial<Record<FieldRole, string>> = {
  businessName: 'עסק לדוגמה בע"מ',
  taxId: '512345678',
  address: 'הדוגמה 1',
  city: 'תל אביב',
  contactName: 'ישראל ישראלי',
  mobile: '0501234567',
  email: 'name@example.co.il',
  signerName: 'ישראל ישראלי',
  branchNumber: '123',
  branchName: 'סניף לדוגמה',
  accountNumber: '123456',
  accountName: 'עסק לדוגמה בע"מ',
}

function sampleValue(f: FieldDef): string {
  if (f.type === 'bank') return BANKS[0].n
  if (f.type === 'choice') return f.default || f.options?.[0] || ''
  if (f.role && SAMPLE_BY_ROLE[f.role]) return SAMPLE_BY_ROLE[f.role]!
  if (f.default) return f.default
  return { text: f.label, textarea: `${f.label}: טקסט לדוגמה`, mobile: '0501234567', email: 'name@example.co.il', taxId: '512345678', digits: '12345' }[f.type] ?? f.label
}

/** An agreement filled with example details, so a preview reads like a real one. */
export function sampleSubmission(def: ContractDefinition): { values: ContractValues; items: ItemRow[] } {
  const raw: ContractValues = {}
  for (const s of def.steps) for (const sec of s.sections) if (sec.kind === 'fields') for (const f of sec.fields) raw[f.key] = sampleValue(f)
  raw[def.sign.signer.key] = sampleValue(def.sign.signer)
  const items = itemsOf(def)
  const rows = (items?.kinds ?? []).map((kind, i) =>
    kind === 'discount'
      ? { id: `s${i}`, kind, name: items!.labels.discount.defaultName || items!.labels.discount.label, details: '', listPrice: '', netPrice: '', discountPct: '20' }
      : { id: `s${i}`, kind, name: items!.labels.fixed.defaultName || 'מוצר לדוגמה', details: 'פירוט לדוגמה', listPrice: '100', netPrice: '80', discountPct: '' },
  )
  return cleanSubmission(def, raw, rows)
}

// A scribble, so the signature box of a preview is not empty.
const SAMPLE_SIGNATURE = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><path d="M20 70 C50 10 70 95 100 45 S150 15 175 60 S230 85 280 30" fill="none" stroke="#1f2a6b" stroke-width="3" stroke-linecap="round"/></svg>').toString('base64')}`

/** The PDF this agreement would print, from what is saved in the editor right now. */
export async function previewPdf(session: StaffSession, id: string): Promise<{ ok: true; pdf: Buffer } | { ok: false; message: string }> {
  const row = await formRow(session, id)
  if (!row) return { ok: false, message: 'ההסכם לא נמצא.' }
  const def = normalizeDefinition(row.draft ?? row.definition)
  if (!def.document.length) return { ok: false, message: 'המסמך ריק: אין עדיין מה להציג.' }
  const { values, items } = sampleSubmission(def)
  const pdf = await renderContractPdf(def, { values, items, signature: SAMPLE_SIGNATURE, signedAt: new Date(), agentName: def.askAgent ? 'סוכן לדוגמה' : null, version: row.draft && row.publishedAt ? row.version + 1 : row.version })
  return { ok: true, pdf }
}
