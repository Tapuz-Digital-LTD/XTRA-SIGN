import { BANKS, allFields, itemsOf, type ContractDefinition, type ContractValues, type FieldDef, type ItemRow } from './definition'

/**
 * The checks the form shows as you type and the server repeats before it
 * signs. One copy, so the two can never disagree.
 */

const digits = (s: string) => s.replace(/\D/g, '')
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Why a value is not acceptable, in words that say how to fix it; null when fine. */
export function fieldError(field: FieldDef, value: string): string | null {
  const s = (value ?? '').trim()
  if (!s) return field.required ? 'שדה חובה' : null
  if (s.length > (field.type === 'textarea' ? 2000 : 200)) return 'ארוך מדי'
  switch (field.type) {
    case 'taxId':
      return digits(s).length === 9 ? null : 'ח.פ / ע.מ הוא 9 ספרות'
    case 'mobile':
      return /^05\d{8}$/.test(digits(s)) ? null : 'מספר נייד: 10 ספרות שמתחילות ב-05'
    case 'email':
      return EMAIL.test(s) ? null : 'כתובת מייל לא תקינה, לדוגמה name@company.co.il'
    case 'digits':
      return /^[\d\s-]+$/.test(s) ? null : 'ספרות בלבד'
    case 'bank':
      return BANKS.some((b) => b.n === s) ? null : 'בחרו בנק מהרשימה'
    case 'choice':
      return field.allowOther || field.options?.includes(s) ? null : 'בחרו אחת מהאפשרויות'
    default:
      return null
  }
}

export function itemError(row: ItemRow): string | null {
  if (!row.name.trim()) return row.kind === 'fixed' ? 'חסר שם מוצר' : 'חסר שם'
  if (row.name.length > 120 || row.details.length > 300) return 'ארוך מדי'
  if (row.kind === 'discount') {
    const p = Number(row.discountPct)
    if (!row.discountPct || !(p > 0 && p < 100)) return 'אחוז הנחה בין 1 ל-99'
  } else {
    if (!(Number(row.netPrice) > 0)) return 'חסר מחיר נטו'
    if (row.listPrice && !(Number(row.listPrice) >= 0)) return 'מחירון לא תקין'
    if (row.listPrice && Number(row.netPrice) > Number(row.listPrice)) return 'המחיר נטו גבוה מהמחירון'
  }
  return null
}

export const AGENT_KEY = '_agent'
export const ITEMS_KEY = '_items'

/** A step's errors by field key, row id, or AGENT_KEY / ITEMS_KEY. */
export function stepErrors(def: ContractDefinition, step: number, values: ContractValues, items: ItemRow[], agentId: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (step === 0 && def.askAgent && !agentId) out[AGENT_KEY] = 'בחרו מי מחתים'
  const sections = def.steps[step]?.sections ?? []
  for (const s of sections) {
    if (s.kind === 'fields') {
      for (const f of s.fields) {
        const e = fieldError(f, values[f.key] ?? '')
        if (e) out[f.key] = e
      }
    } else {
      if (!items.length) out[ITEMS_KEY] = 'הוסיפו לפחות שורה אחת'
      if (items.length > 50) out[ITEMS_KEY] = 'עד 50 שורות'
      for (const r of items) {
        const e = itemError(r)
        if (e) out[r.id] = e
      }
    }
  }
  return out
}

/** Everything, for the server: the first step with an error, or null when the agreement may be signed. */
export function firstInvalidStep(def: ContractDefinition, values: ContractValues, items: ItemRow[], agentId: string | null): { step: number; errors: Record<string, string> } | null {
  for (let i = 0; i < def.steps.length; i++) {
    const errors = stepErrors(def, i, values, items, agentId)
    if (Object.keys(errors).length) return { step: i, errors }
  }
  const signer = fieldError(def.sign.signer, values[def.sign.signer.key] ?? '')
  if (signer) return { step: def.steps.length, errors: { [def.sign.signer.key]: signer } }
  return null
}

/**
 * What the browser sent, reduced to what the definition asks: unknown keys are
 * dropped, every value is a trimmed string, rows keep only their known fields.
 */
export function cleanSubmission(def: ContractDefinition, rawValues: unknown, rawItems: unknown): { values: ContractValues; items: ItemRow[] } {
  const src = rawValues && typeof rawValues === 'object' ? (rawValues as Record<string, unknown>) : {}
  const values: ContractValues = {}
  for (const f of allFields(def)) {
    const v = src[f.key]
    values[f.key] = typeof v === 'string' ? v.trim().slice(0, 2000) : ''
    if (f.type === 'bank') values[`${f.key}Name`] = BANKS.find((b) => b.n === values[f.key])?.name ?? ''
  }
  const itemsDef = itemsOf(def)
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const items: ItemRow[] = !itemsDef || !Array.isArray(rawItems)
    ? []
    : rawItems.slice(0, 51).flatMap((r, i) => {
        if (!r || typeof r !== 'object') return []
        const row = r as Record<string, unknown>
        const kind = row.kind === 'fixed' || row.kind === 'discount' ? row.kind : null
        if (!kind || !itemsDef.kinds.includes(kind)) return []
        return [{ id: str(row.id, 40) || `r${i}`, kind, name: str(row.name, 200), details: str(row.details, 400), listPrice: str(row.listPrice, 12), netPrice: str(row.netPrice, 12), discountPct: str(row.discountPct, 6) }]
      })
  return { values, items }
}
