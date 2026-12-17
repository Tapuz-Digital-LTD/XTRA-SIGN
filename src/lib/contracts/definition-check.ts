import type { ContractDefinition, DocBlock, FieldDef, FieldRole, FieldType, ItemKind, ItemsDef, Section, StepDef, StepIcon } from './definition'

/**
 * An agreement built in the editor is data someone typed. Before it is stored
 * it is reduced to exactly what a definition may hold, and before it goes live
 * it must have no problems. The editor runs the same check as it is typed, so
 * what it shows and what the server accepts can never disagree.
 *
 * Shared by the browser and the server: no server imports here.
 */

export const FIELD_TYPES: Record<FieldType, string> = {
  text: 'טקסט קצר',
  textarea: 'טקסט ארוך',
  mobile: 'נייד',
  email: 'מייל',
  taxId: 'ח.פ / ע.מ',
  digits: 'ספרות',
  bank: 'בנק (מרשימה)',
  choice: 'בחירה מאפשרויות',
}

/** What the system does with a field, in words. A role may be used once. */
export const FIELD_ROLES: Record<FieldRole, string> = {
  businessName: 'שם העסק',
  taxId: 'ח.פ / ע.מ',
  address: 'כתובת',
  city: 'עיר',
  contactName: 'שם איש הקשר',
  mobile: 'נייד (לשם נשלח ה-SMS)',
  email: 'מייל (לשם נשלח ה-PDF)',
  signerName: 'שם החותם',
  bankNumber: 'בנק',
  bankName: 'שם הבנק',
  branchNumber: 'מספר סניף',
  branchName: 'שם הסניף',
  accountNumber: 'מספר חשבון',
  accountName: 'שם החשבון',
  paymentTerms: 'תנאי תשלום',
}

export const STEP_ICONS: Record<StepIcon, string> = { business: 'עסק', items: 'מוצרים', bank: 'בנק', details: 'פרטים' }

export const BLOCK_TYPES: Record<DocBlock['type'], string> = {
  addressee: 'לכבוד + תאריך',
  subject: 'שורת נדון',
  heading: 'כותרת',
  paragraph: 'פסקה',
  clause: 'סעיף ממוספר',
  items: 'טבלת המוצרים',
  box: 'מסגרת מודגשת',
  fieldGrid: 'טבלת פרטים',
  signatures: 'חתימות',
  pageBreak: 'מעבר עמוד',
}

/** Values the document can show that are not fields. */
export const EXTRA_PLACEHOLDERS: Record<string, string> = { signedAt: 'תאריך החתימה', agentName: 'שם הסוכן', version: 'מספר הנוסח' }

const ASSET = /^[\w-]+\.(jpe?g|png)$/i
const KEY = /^[A-Za-z][\w]{0,40}$/
const STEP_ID = /^[A-Za-z][\w-]{0,30}$/

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : [])
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const opt = (v: unknown, max: number): string | undefined => text(v, max).trim() || undefined

function field(raw: unknown): FieldDef {
  const r = obj(raw)
  const type = (Object.keys(FIELD_TYPES) as FieldType[]).find((t) => t === r.type) ?? 'text'
  const role = (Object.keys(FIELD_ROLES) as FieldRole[]).find((x) => x === r.role)
  const options = type === 'choice' ? list(r.options, 12).map((o) => text(o, 60).trim()).filter(Boolean) : undefined
  return {
    key: text(r.key, 41),
    label: text(r.label, 80),
    type,
    ...(r.required === true ? { required: true } : {}),
    ...(opt(r.hint, 200) ? { hint: opt(r.hint, 200) } : {}),
    ...(opt(r.placeholder, 200) ? { placeholder: opt(r.placeholder, 200) } : {}),
    ...(options ? { options } : {}),
    ...(type === 'choice' && r.allowOther === true ? { allowOther: true } : {}),
    ...(opt(r.default, 200) ? { default: opt(r.default, 200) } : {}),
    ...(role ? { role } : {}),
  }
}

function itemsDef(raw: unknown): ItemsDef {
  const r = obj(raw)
  const kinds = list(r.kinds, 2).filter((k): k is ItemKind => k === 'discount' || k === 'fixed')
  const labels = obj(r.labels)
  const label = (kind: ItemKind) => {
    const l = obj(labels[kind])
    return { label: text(l.label, 60), add: text(l.add, 60), ...(opt(l.defaultName, 120) ? { defaultName: opt(l.defaultName, 120) } : {}), ...(opt(l.placeholder, 120) ? { placeholder: opt(l.placeholder, 120) } : {}) }
  }
  const columns = list(r.columns, 4).map((c) => text(c, 40))
  return {
    ...(opt(r.audience, 200) ? { audience: opt(r.audience, 200) } : {}),
    kinds: [...new Set(kinds)],
    labels: { discount: label('discount'), fixed: label('fixed') },
    columns: [columns[0] ?? '', columns[1] ?? '', columns[2] ?? '', columns[3] ?? ''],
    ...(opt(r.note, 300) ? { note: opt(r.note, 300) } : {}),
  }
}

function section(raw: unknown): Section {
  const r = obj(raw)
  if (r.kind === 'items') return { kind: 'items', items: itemsDef(r.items) }
  return { kind: 'fields', ...(opt(r.title, 80) ? { title: opt(r.title, 80) } : {}), ...(r.columns === 2 || r.columns === 3 ? { columns: r.columns } : {}), fields: list(r.fields, 20).map(field) }
}

function step(raw: unknown): StepDef {
  const r = obj(raw)
  const icon = (Object.keys(STEP_ICONS) as StepIcon[]).find((i) => i === r.icon) ?? 'details'
  return { id: text(r.id, 31), title: text(r.title, 60), ...(opt(r.subtitle, 200) ? { subtitle: opt(r.subtitle, 200) } : {}), icon, sections: list(r.sections, 6).map(section) }
}

function block(raw: unknown): DocBlock | null {
  const r = obj(raw)
  const lines = (v: unknown) => list(v, 40).map((l) => text(l, 4000))
  switch (r.type) {
    case 'addressee':
    case 'pageBreak':
      return { type: r.type }
    case 'subject':
    case 'heading':
    case 'paragraph':
      return { type: r.type, text: text(r.text, 4000) }
    case 'clause':
      return { type: 'clause', title: text(r.title, 300), items: lines(r.items), ...(r.lettered === true ? { lettered: true } : {}) }
    case 'items':
    case 'signatures':
      return { type: r.type, title: text(r.title, 400) }
    case 'box':
      return { type: 'box', lines: lines(r.lines) }
    case 'fieldGrid':
      return { type: 'fieldGrid', title: text(r.title, 200), cells: list(r.cells, 24).map((c) => ({ label: text(obj(c).label, 80), value: text(obj(c).value, 300), ...(obj(c).wide === true ? { wide: true } : {}) })) }
    default:
      return null
  }
}

/** Whatever was sent, as a definition holding only what a definition may hold. Says nothing about whether it is complete. */
export function normalizeDefinition(raw: unknown): ContractDefinition {
  const r = obj(raw)
  const sign = obj(r.sign)
  const company = obj(r.company)
  const invite = obj(r.invite)
  const steps = list(r.steps, 8).map(step)
  const editable = list(invite.editableSteps, 8).map((s) => text(s, 31)).filter((id) => steps.some((s) => s.id === id))
  return {
    title: text(r.title, 120),
    ...(opt(r.subtitle, 200) ? { subtitle: opt(r.subtitle, 200) } : {}),
    askAgent: r.askAgent === true,
    steps,
    sign: {
      title: text(sign.title, 60),
      ...(opt(sign.subtitle, 200) ? { subtitle: opt(sign.subtitle, 200) } : {}),
      // The signer's name is always a required line of text, and always means "the signer".
      signer: { ...field(sign.signer), type: 'text', required: true, role: 'signerName' },
      consent: text(sign.consent, 400),
      ...(opt(sign.termsSummary, 400) ? { termsSummary: opt(sign.termsSummary, 400) } : {}),
    },
    document: list(r.document, 200).map(block).filter((b): b is DocBlock => b !== null),
    ...(r.crm === 'supplier-quote' ? { crm: 'supplier-quote' as const } : {}),
    ...(r.invite && editable.length ? { invite: { editableSteps: editable } } : {}),
    company: { name: text(company.name, 120), signatureImage: text(company.signatureImage, 80), logo: text(company.logo, 80), footer: text(company.footer, 300) },
  }
}

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g

/** Every `{{key}}` the agreement's texts may use: its fields, a bank's name, and the extras. */
export function placeholderKeys(def: ContractDefinition): Map<string, string> {
  const keys = new Map<string, string>()
  const add = (f: FieldDef) => {
    if (!f.key) return
    keys.set(f.key, f.label || f.key)
    if (f.type === 'bank') keys.set(`${f.key}Name`, `${f.label || 'בנק'} (שם)`)
  }
  for (const s of def.steps) for (const sec of s.sections) if (sec.kind === 'fields') sec.fields.forEach(add)
  add(def.sign.signer)
  for (const [k, label] of Object.entries(EXTRA_PLACEHOLDERS)) keys.set(k, label)
  return keys
}

/** What stops this agreement from going live, in words that say where and what. Empty when it may be published. */
export function definitionProblems(def: ContractDefinition): string[] {
  const out: string[] = []
  if (!def.title.trim()) out.push('כללי: חסרה כותרת להסכם.')
  if (!def.company.name.trim()) out.push('כללי: חסר שם החברה.')
  if (def.company.logo && !ASSET.test(def.company.logo)) out.push('כללי: קובץ הלוגו אינו תקין.')
  if (def.company.signatureImage && !ASSET.test(def.company.signatureImage)) out.push('כללי: קובץ חתימת החברה אינו תקין.')

  if (!def.steps.length) out.push('שלבים: צריך לפחות שלב אחד.')
  const stepIds = new Set<string>()
  const keys = new Map<string, string>()
  const roles = new Map<FieldRole, string>()
  let itemsSections = 0
  const checkField = (f: FieldDef, where: string) => {
    const name = f.label.trim() || 'שדה בלי שם'
    if (!f.label.trim()) out.push(`${where}: יש שדה בלי שם.`)
    if (!KEY.test(f.key) || f.key.startsWith('_')) out.push(`${where}: לשדה "${name}" יש מזהה לא תקין.`)
    else if (keys.has(f.key)) out.push(`${where}: השדה "${name}" כפול (אותו מזהה כמו "${keys.get(f.key)}").`)
    else keys.set(f.key, name)
    if (f.type === 'choice' && !f.options?.length) out.push(`${where}: לשדה "${name}" צריך לפחות אפשרות אחת לבחירה.`)
    if (f.type === 'choice' && f.default && !f.allowOther && !f.options?.includes(f.default)) out.push(`${where}: ברירת המחדל של "${name}" אינה אחת מהאפשרויות.`)
    if (f.role) {
      if (roles.has(f.role)) out.push(`${where}: שני שדות מסומנים כ"${FIELD_ROLES[f.role]}" ("${roles.get(f.role)}" ו"${name}"). רק אחד יכול.`)
      else roles.set(f.role, name)
    }
  }
  def.steps.forEach((s, i) => {
    const where = `שלב ${i + 1}${s.title.trim() ? ` (${s.title.trim()})` : ''}`
    if (!s.title.trim()) out.push(`שלב ${i + 1}: חסרה כותרת.`)
    if (!STEP_ID.test(s.id) || stepIds.has(s.id)) out.push(`${where}: מזהה השלב אינו תקין.`)
    stepIds.add(s.id)
    if (!s.sections.length) out.push(`${where}: השלב ריק. הוסיפו שדות או מחקו אותו.`)
    for (const sec of s.sections) {
      if (sec.kind === 'fields') {
        if (!sec.fields.length) out.push(`${where}: יש קבוצת שדות ריקה.`)
        sec.fields.forEach((f) => checkField(f, where))
      } else {
        itemsSections++
        const it = sec.items
        if (!it.kinds.length) out.push(`${where}: בטבלת המוצרים צריך לבחור לפחות סוג שורה אחד.`)
        for (const k of it.kinds) if (!it.labels[k].label.trim() || !it.labels[k].add.trim()) out.push(`${where}: בטבלת המוצרים חסר שם או טקסט כפתור לסוג השורה.`)
        if (it.columns.some((c) => !c.trim())) out.push(`${where}: בטבלת המוצרים חסרה כותרת עמודה.`)
      }
    }
  })
  if (itemsSections > 1) out.push('שלבים: אפשר רק טבלת מוצרים אחת בהסכם.')
  for (const f of allFieldsOf(def)) if (f.type === 'bank' && keys.has(`${f.key}Name`)) out.push(`שלבים: המזהה של "${keys.get(`${f.key}Name`)}" מתנגש עם שדה הבנק "${f.label}".`)

  if (!def.sign.title.trim()) out.push('חתימה: חסרה כותרת לשלב החתימה.')
  if (!def.sign.consent.trim()) out.push('חתימה: חסר נוסח האישור שהחותם מסמן.')
  checkField(def.sign.signer, 'חתימה')

  const known = placeholderKeys(def)
  const unknown = new Set<string>()
  const scan = (s: string) => {
    for (const m of s.matchAll(PLACEHOLDER)) if (!known.has(m[1])) unknown.add(m[1])
  }
  scan(def.sign.consent)
  if (!def.document.length) out.push('נוסח ההסכם: המסמך ריק.')
  let signatures = 0
  let itemBlocks = 0
  def.document.forEach((b, i) => {
    const where = `נוסח ההסכם, חלק ${i + 1} (${BLOCK_TYPES[b.type]})`
    if ('text' in b) {
      if (!b.text.trim()) out.push(`${where}: ריק.`)
      scan(b.text)
    }
    if ('title' in b) scan(b.title)
    if (b.type === 'clause') {
      if (!b.title.trim()) out.push(`${where}: חסרה כותרת לסעיף.`)
      if (!b.items.some((x) => x.trim())) out.push(`${where}: הסעיף ריק.`)
      b.items.forEach(scan)
    }
    if (b.type === 'box') {
      if (!b.lines.some((x) => x.trim())) out.push(`${where}: ריקה.`)
      b.lines.forEach(scan)
    }
    if (b.type === 'fieldGrid') {
      if (!b.cells.length) out.push(`${where}: אין בה שורות.`)
      b.cells.forEach((c) => scan(c.value))
    }
    if (b.type === 'signatures') signatures++
    if (b.type === 'items') itemBlocks++
  })
  if (def.document.length && signatures !== 1) out.push(signatures ? 'נוסח ההסכם: יש יותר מחלק חתימות אחד.' : 'נוסח ההסכם: חסר חלק "חתימות". בלי זה החתימה לא תופיע במסמך.')
  if (itemsSections && !itemBlocks) out.push('נוסח ההסכם: בטופס יש טבלת מוצרים, אבל היא לא מופיעה במסמך. הוסיפו חלק "טבלת המוצרים".')
  if (!itemsSections && itemBlocks) out.push('נוסח ההסכם: במסמך יש "טבלת המוצרים", אבל בטופס אין טבלה כזו.')
  if (itemBlocks > 1) out.push('נוסח ההסכם: טבלת המוצרים מופיעה יותר מפעם אחת.')
  for (const k of unknown) out.push(`נוסח ההסכם: מופיע {{${k}}}, אבל אין שדה כזה בטופס.`)

  if (def.crm === 'supplier-quote' && !(roles.has('businessName') && roles.has('taxId'))) out.push('כללי: שמירה ב-Fireberry דורשת שדה שמסומן "שם העסק" ושדה שמסומן "ח.פ / ע.מ".')
  if (def.invite && !(roles.has('mobile') || roles.has('email'))) out.push('כללי: קישור פרטי דורש שדה נייד או שדה מייל, כדי שיהיה לאן לשלוח.')
  return out
}

const allFieldsOf = (def: ContractDefinition): FieldDef[] => [...def.steps.flatMap((s) => s.sections.flatMap((sec) => (sec.kind === 'fields' ? sec.fields : []))), def.sign.signer]

/** A short id nothing else in the definition uses: `prefix1`, `prefix2`… */
export function freshId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`
}

export const fieldKeys = (def: ContractDefinition): string[] => allFieldsOf(def).map((f) => f.key)

/** Where a new agreement starts: one step, the fields every agreement needs, and a document with the parts it must have. */
export function blankDefinition(company: ContractDefinition['company']): ContractDefinition {
  return {
    title: 'הסכם חדש',
    askAgent: false,
    steps: [
      {
        id: 'details',
        title: 'פרטים',
        icon: 'details',
        sections: [
          {
            kind: 'fields',
            columns: 2,
            fields: [
              { key: 'businessName', label: 'שם העסק', type: 'text', required: true, role: 'businessName' },
              { key: 'taxId', label: 'ח.פ / ע.מ', type: 'taxId', required: true, role: 'taxId' },
              { key: 'contactName', label: 'איש קשר', type: 'text', required: true, role: 'contactName' },
              { key: 'phone', label: 'נייד', type: 'mobile', required: true, role: 'mobile' },
              { key: 'email', label: 'מייל', type: 'email', required: true, role: 'email' },
            ],
          },
        ],
      },
    ],
    sign: { title: 'סיכום וחתימה', subtitle: 'בודקים שהכול נכון וחותמים', signer: { key: 'signerName', label: 'שם החותם', type: 'text', required: true, role: 'signerName' }, consent: 'קראתי את ההסכם ואני מאשר/ת את תנאיו בשם {{businessName}}' },
    document: [{ type: 'addressee' }, { type: 'subject', text: 'הנדון: הסכם' }, { type: 'paragraph', text: 'כאן כותבים את פתיח ההסכם.' }, { type: 'clause', title: 'כללי', items: ['כאן כותבים את הסעיף הראשון.'] }, { type: 'signatures', title: 'חתימות' }],
    company,
  }
}
