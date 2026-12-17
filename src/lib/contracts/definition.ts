/**
 * The agreement engine's one idea: an agreement is data.
 *
 * A definition says which steps the signing form has, which fields each step
 * asks, whether there is an items table (gift card discount rows and fixed
 * price rows), and how the printed document reads. The form, the validation,
 * the PDF and (later) the CRM save are all driven by it, so a new agreement is
 * a new definition, not new code. The supplier agreement is the first one.
 *
 * Shared by the browser and the server: no server imports here.
 */

/** What a field's value is, which decides its keyboard, its check and how it prints. */
export type FieldType = 'text' | 'email' | 'mobile' | 'taxId' | 'digits' | 'bank' | 'choice' | 'textarea'

/**
 * What a field means to the system, independent of its label. Notifications,
 * the CRM save and the list screen read values by role, so an agreement can
 * call its fields anything.
 */
export type FieldRole =
  | 'businessName'
  | 'taxId'
  | 'address'
  | 'city'
  | 'contactName'
  | 'mobile'
  | 'email'
  | 'signerName'
  | 'bankName'
  | 'bankNumber'
  | 'branchName'
  | 'branchNumber'
  | 'accountName'
  | 'accountNumber'
  | 'paymentTerms'

export type FieldDef = {
  key: string
  label: string
  type: FieldType
  required?: boolean
  hint?: string
  placeholder?: string
  /** `choice`: the buttons offered. */
  options?: string[]
  /** `choice`: an "אחר" button that opens a free text box. */
  allowOther?: boolean
  default?: string
  role?: FieldRole
}

export type ItemKind = 'discount' | 'fixed'

/** One row of the items table: a discount off a voucher's value, or a fixed price. */
export type ItemRow = {
  id: string
  kind: ItemKind
  name: string
  details: string
  /** fixed: price list, ₪ */
  listPrice: string
  /** fixed: net price to the company, ₪ */
  netPrice: string
  /** discount: % off the voucher's value */
  discountPct: string
}

export type ItemsDef = {
  /** The line above the table, printed and shown as is. */
  audience?: string
  /** Which row kinds may be added; the first is the default row. */
  kinds: ItemKind[]
  labels: Record<ItemKind, { label: string; add: string; defaultName?: string; placeholder?: string }>
  /** Column headers: [type, details, price list, net price]. */
  columns: [string, string, string, string]
  note?: string
}

export type Section = { kind: 'fields'; title?: string; columns?: 2 | 3; fields: FieldDef[] } | { kind: 'items'; items: ItemsDef }

export type StepIcon = 'business' | 'items' | 'bank' | 'details'

export type StepDef = { id: string; title: string; subtitle?: string; icon: StepIcon; sections: Section[] }

/**
 * The printed document, top to bottom. Text may hold `{{fieldKey}}`, replaced
 * by what was filled in. `clause` and `items` blocks are numbered in order.
 */
export type DocBlock =
  | { type: 'addressee' }
  | { type: 'subject'; text: string }
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'clause'; title: string; items: string[]; lettered?: boolean }
  | { type: 'items'; title: string }
  | { type: 'pageBreak' }
  | { type: 'box'; lines: string[] }
  | { type: 'fieldGrid'; title: string; cells: { label: string; value: string; wide?: boolean }[] }
  | { type: 'signatures'; title: string }

export type ContractDefinition = {
  /** The form's header and the PDF's file name. */
  title: string
  subtitle?: string
  /** Ask who is collecting the signature, from the agents list. */
  askAgent: boolean
  steps: StepDef[]
  /** The last step is always the summary and the signature; these are its words. */
  sign: { title: string; subtitle?: string; signer: FieldDef; consent: string; termsSummary?: string }
  document: DocBlock[]
  /**
   * What "save to Fireberry" does. 'supplier-quote': find the supplier by ח.פ
   * (or create it), and record the agreement as a signed supplier quote with
   * its rows and the PDF. Read by role, so any agreement with those roles fits.
   */
  crm?: 'supplier-quote'
  /**
   * The private link a staff member sends from a CRM card: everything comes
   * filled in, and the signer may change only these steps (by id). The other
   * steps — the items and the terms — are shown read-only in the summary.
   */
  invite?: { editableSteps: string[] }
  /** The other side: its signature is added to every signed copy automatically. */
  company: { name: string; signatureImage: string; logo: string; footer: string }
}

/** Every field the definition asks, in order, the signer's name last. */
export function allFields(def: ContractDefinition): FieldDef[] {
  const out: FieldDef[] = []
  for (const step of def.steps) for (const s of step.sections) if (s.kind === 'fields') out.push(...s.fields)
  out.push(def.sign.signer)
  return out
}

export function itemsOf(def: ContractDefinition): ItemsDef | null {
  for (const step of def.steps) for (const s of step.sections) if (s.kind === 'items') return s.items
  return null
}

export type ContractValues = Record<string, string>

/** The value of the field that plays a role, '' when the agreement has none. */
export function byRole(def: ContractDefinition, values: ContractValues, role: FieldRole): string {
  const field = allFields(def).find((f) => f.role === role)
  return field ? (values[field.key] ?? '').trim() : ''
}

/** `{{key}}` → the filled value. Unknown keys become ''. */
export function fill(text: string, values: ContractValues, extra: Record<string, string> = {}): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => (extra[k] ?? values[k] ?? '').trim())
}

let seq = 0
export function newItem(items: ItemsDef, kind: ItemKind = items.kinds[0]): ItemRow {
  return { id: `r${Date.now().toString(36)}${(seq++).toString(36)}`, kind, name: items.labels[kind].defaultName ?? '', details: '', listPrice: '', netPrice: '', discountPct: '' }
}

export function emptyValues(def: ContractDefinition): ContractValues {
  return Object.fromEntries(allFields(def).map((f) => [f.key, f.default ?? '']))
}

/** How a row reads in the document's table: [type, details, price list, net]. */
export function itemCells(row: ItemRow, items: ItemsDef): [string, string, string, string] {
  if (row.kind === 'discount') {
    return [row.name || items.labels.discount.label, row.details, 'לפי שווי השובר', row.discountPct ? `${row.discountPct}% הנחה משווי השובר` : '']
  }
  return [row.name, row.details, row.listPrice ? `${row.listPrice} ₪` : '', row.netPrice ? `${row.netPrice} ₪` : '']
}

/** A fixed-price row's discount off its price list, for display; null when not computable. */
export function itemDiscount(row: ItemRow): number | null {
  const list = Number(row.listPrice)
  const net = Number(row.netPrice)
  if (!list || !net || net > list) return null
  return Math.round((1 - net / list) * 100)
}

export const LETTERS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט', 'י']

export const BANKS = [
  { n: '12', name: 'בנק הפועלים' },
  { n: '10', name: 'בנק לאומי' },
  { n: '11', name: 'בנק דיסקונט' },
  { n: '20', name: 'בנק מזרחי טפחות' },
  { n: '31', name: 'הבנק הבינלאומי' },
  { n: '17', name: 'בנק מרכנתיל' },
  { n: '14', name: 'בנק אוצר החייל' },
  { n: '13', name: 'בנק אגוד' },
  { n: '46', name: 'בנק מסד' },
  { n: '52', name: 'בנק פועלי אגודת ישראל' },
  { n: '54', name: 'בנק ירושלים' },
  { n: '18', name: 'וואן זירו' },
  { n: '09', name: 'בנק הדואר' },
]
