/**
 * The operations form — the rules both the server and the browser read:
 * what is asked, what counts as answered, and which state a form is in.
 * Pure: no database, no DOM.
 */

export type OpsQuestionType = 'text' | 'textarea' | 'date' | 'choice' | 'banners' | 'files'

export type OpsQuestion = {
  id: string
  type: OpsQuestionType
  label: string
  help?: string
  required: boolean
  enabled: boolean
  /** choice */
  options?: string[]
  allowOther?: boolean
  /** text / textarea */
  maxLength?: number
  /** date: also ask for a round hour in this range, e.g. [10, 16] */
  hours?: [number, number]
  /** Added by staff, not one of the built-in questions. */
  custom?: boolean
}

export type ChoiceAnswer = { value: string; other?: string }
/** The banner sizes a customer who designs their own needs, in pixels (width × height). */
export const BANNER_SIZES = [
  { label: 'מובייל', width: 1125, height: 420 },
  { label: 'מייל', width: 600, height: 273 },
  { label: 'באנר אתר', width: 1920, height: 273 },
] as const

export type BannersAnswer = { needed: 'yes' | 'no'; maker?: 'xtra' | 'customer' }
/** A date answer: a plain 'YYYY-MM-DD', or with the hour when the question asks for one. */
export type DateAnswer = string | { date?: string; hour?: string }
export const DISTRIBUTION_HOURS: [number, number] = [10, 16]

export const dateOf = (answer: unknown): string | null => (typeof answer === 'string' ? answer : typeof (answer as { date?: unknown } | null)?.date === 'string' ? (answer as { date: string }).date : null)
export const hourOf = (answer: unknown): string | null => (typeof (answer as { hour?: unknown } | null)?.hour === 'string' ? (answer as { hour: string }).hour : null)
/** The round hours a date question offers, as 'HH:00'. */
export const hoursOf = (question: Pick<OpsQuestion, 'hours'>): string[] =>
  question.hours ? Array.from({ length: question.hours[1] - question.hours[0] + 1 }, (_, i) => `${String(question.hours![0] + i).padStart(2, '0')}:00`) : []
export type OpsAnswers = Record<string, unknown>

export const OTHER = 'אחר'
export const MAX_QUESTIONS = 30
export const MAX_FILES = 20
export const MAX_FILE_BYTES = 25 * 1024 * 1024
const TEXT_LIMIT = 200
const AREA_LIMIT = 2000

export const DEFAULT_QUESTIONS: OpsQuestion[] = [
  {
    id: 'event_type',
    type: 'choice',
    label: 'לאיזה אירוע?',
    required: true,
    enabled: true,
    allowOther: true,
    options: ['ראש השנה', 'פסח', 'חנוכה', 'פורים', 'יום הולדת', 'יום האישה', 'אירוע חברה', 'תודה והוקרה'],
  },
  { id: 'distribution_date', type: 'date', label: 'מתי להפיץ?', help: 'היום והשעה שבהם העובדים יקבלו את השי. אפשר לבחור שעה בין 10:00 ל-16:00.', required: true, enabled: true, hours: DISTRIBUTION_HOURS },
  {
    id: 'greeting',
    type: 'textarea',
    label: 'מה הברכה?',
    help: 'הטקסט שהעובדים יראו כשיקבלו את השי. כתבו בדיוק כמו שתרצו שיופיע.',
    required: true,
    enabled: true,
    maxLength: 400,
  },
  {
    id: 'banners',
    type: 'banners',
    label: 'צריך באנרים מותאמים לאירוע?',
    help: 'תמונות עם העיצוב שלכם, שמופיעות לעובדים לצד הברכה.',
    required: true,
    enabled: true,
  },
  { id: 'files', type: 'files', label: 'קבצים', help: 'לוגו, באנרים, קובץ עובדים. אפשר לצרף עכשיו או לחזור ולהוסיף אחר כך.', required: false, enabled: true },
  { id: 'notes', type: 'textarea', label: 'יש עוד משהו שחשוב שנדע?', required: false, enabled: true },
]

/** The two details staff may fill in ahead; left empty, the customer is asked. */
const PREFILL: Record<'customerName' | 'orderNumber', OpsQuestion> = {
  customerName: { id: 'customerName', type: 'text', label: 'שם החברה', required: true, enabled: true },
  orderNumber: { id: 'orderNumber', type: 'text', label: 'מספר הזמנה', help: 'מופיע באישור ההזמנה שקיבלתם מאיתנו.', required: true, enabled: true },
}

const filled = (value: string | null | undefined) => typeof value === 'string' && value.trim() !== ''

export function visibleQuestions(form: { customerName: string | null; orderNumber: string | null; questions: OpsQuestion[] }): OpsQuestion[] {
  return [
    ...(filled(form.customerName) ? [] : [PREFILL.customerName]),
    ...(filled(form.orderNumber) ? [] : [PREFILL.orderNumber]),
    ...form.questions.filter((q) => q.enabled),
  ]
}

// ── answers ──────────────────────────────────────────────────────────────

function realDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** The answer in its stored shape, or `undefined` when it is not one. */
function cleanAnswer(question: OpsQuestion, raw: unknown): unknown {
  switch (question.type) {
    case 'text':
    case 'textarea': {
      if (typeof raw !== 'string') return undefined
      const text = raw.trim().slice(0, question.maxLength ?? (question.type === 'text' ? TEXT_LIMIT : AREA_LIMIT))
      return text === '' ? undefined : text
    }
    case 'date': {
      if (!question.hours) return typeof raw === 'string' && realDate(raw) ? raw : undefined
      // With an hour: either half may arrive first, and either alone is kept.
      const date = dateOf(raw)
      const hour = hourOf(raw)
      const okDate = date && realDate(date) ? date : undefined
      const okHour = hour && hoursOf(question).includes(hour) ? hour : undefined
      return okDate || okHour ? { ...(okDate ? { date: okDate } : {}), ...(okHour ? { hour: okHour } : {}) } : undefined
    }
    case 'choice': {
      const value = (raw as ChoiceAnswer | null)?.value
      if (typeof value !== 'string') return undefined
      if (question.allowOther && value === OTHER) {
        const other = (raw as ChoiceAnswer).other
        const text = typeof other === 'string' ? other.trim().slice(0, TEXT_LIMIT) : ''
        return text ? { value, other: text } : { value }
      }
      return question.options?.includes(value) ? { value } : undefined
    }
    case 'banners': {
      const { needed, maker } = (raw ?? {}) as BannersAnswer
      if (needed === 'no') return { needed }
      if (needed !== 'yes') return undefined
      return maker === 'xtra' || maker === 'customer' ? { needed, maker } : { needed }
    }
    case 'files':
      return undefined // files live in their own table
  }
}

/** Lays a partial save over the stored answers; anything not on the form, or malformed, is dropped. */
export function mergeAnswers(questions: OpsQuestion[], current: OpsAnswers, patch: Record<string, unknown>): OpsAnswers {
  const next: OpsAnswers = { ...current }
  for (const question of questions) {
    if (!(question.id in patch)) continue
    const raw = patch[question.id]
    const clean = raw === null || raw === '' ? undefined : cleanAnswer(question, raw)
    if (clean === undefined) {
      // A malformed value must not wipe a good answer; only an explicit clear does.
      if (raw === null || raw === '') delete next[question.id]
    } else next[question.id] = clean
  }
  return next
}

function answered(question: OpsQuestion, answer: unknown): boolean {
  if (answer === undefined || answer === null) return false
  if (question.type === 'choice') {
    const a = answer as ChoiceAnswer
    return a.value === OTHER ? Boolean(a.other) : Boolean(a.value)
  }
  if (question.type === 'banners') {
    const a = answer as BannersAnswer
    return a.needed === 'no' || (a.needed === 'yes' && Boolean(a.maker))
  }
  if (question.type === 'date' && question.hours) return Boolean(dateOf(answer) && hourOf(answer))
  return true
}

export function missingAnswers(questions: OpsQuestion[], answers: OpsAnswers): string[] {
  return questions.filter((q) => q.required && q.type !== 'files' && !answered(q, answers[q.id])).map((q) => q.id)
}

export function progressOf(questions: OpsQuestion[], answers: OpsAnswers): { done: number; total: number } {
  const required = questions.filter((q) => q.required && q.type !== 'files')
  return { done: required.length - missingAnswers(questions, answers).length, total: required.length }
}

export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d}.${m}.${y}`
}

/** An answer as a person would say it — for the staff card and the email. */
export function formatAnswer(question: OpsQuestion, answer: unknown): string {
  if (answer === undefined || answer === null) return ''
  if (question.type === 'choice') {
    const a = answer as ChoiceAnswer
    return a.value === OTHER ? (a.other ?? OTHER) : a.value
  }
  if (question.type === 'banners') {
    const a = answer as BannersAnswer
    if (a.needed === 'no') return 'לא צריך'
    return a.maker === 'xtra' ? 'כן, XTRA מכינה' : a.maker === 'customer' ? 'כן, הלקוח מכין' : 'כן'
  }
  if (question.type === 'date') {
    const date = dateOf(answer)
    const hour = hourOf(answer)
    return [date ? formatDate(date) : '', hour ? `בשעה ${hour}` : ''].filter(Boolean).join(' ')
  }
  return typeof answer === 'string' ? answer : ''
}

// ── state ────────────────────────────────────────────────────────────────

export type OpsFormState = 'draft' | 'sent' | 'opened' | 'filling' | 'submitted' | 'handled'

export const STATE_LABELS: Record<OpsFormState, string> = {
  draft: 'טרם נשלח',
  sent: 'נשלח',
  opened: 'נפתח',
  filling: 'במילוי',
  submitted: 'הושלם',
  handled: 'סיום תפעול',
}

/**
 * The stages the team marks after the customer is done, in order, between
 * "הושלם" and "טופל" ("נראות נשלחה", …). Each organisation edits its own list.
 * A form keeps the history of what was marked; its current stage is the last.
 */
export type OpsStage = { id: string; label: string }
export type StageMark = { stageId: string | null; label: string | null; at: string; by: string | null }
export const DEFAULT_STAGES: OpsStage[] = [{ id: 'visuals', label: 'נראות נשלחה' }]
export const MAX_STAGES = 10

export function currentStage(history: unknown): StageMark | null {
  const list = Array.isArray(history) ? (history as StageMark[]) : []
  const last = list.at(-1)
  return last?.stageId ? last : null
}

export function cleanStages(raw: unknown): OpsStage[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_STAGES) return null
  const out: OpsStage[] = []
  for (const item of raw as Record<string, unknown>[]) {
    const label = typeof item?.label === 'string' ? item.label.trim().slice(0, 40) : ''
    if (!label || out.some((s) => s.label === label)) return null
    const id = typeof item.id === 'string' && /^[a-z0-9_]{2,40}$/.test(item.id) && !out.some((s) => s.id === item.id) ? item.id : `s_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`
    out.push({ id, label })
  }
  return out
}

type Stamp = Date | string | null | undefined
export function opsFormState(t: { sentAt?: Stamp; firstOpenedAt?: Stamp; startedAt?: Stamp; submittedAt?: Stamp; handledAt?: Stamp }): OpsFormState {
  if (t.handledAt) return 'handled'
  if (t.submittedAt) return 'submitted'
  if (t.startedAt) return 'filling'
  if (t.firstOpenedAt) return 'opened'
  if (t.sentAt) return 'sent'
  return 'draft'
}

export type OpsFilter = 'all' | 'waiting' | 'submitted' | 'working' | 'handled'
export const FILTER_LABELS: Record<OpsFilter, string> = { all: 'הכול', waiting: 'מחכים ללקוח', submitted: 'הושלמו, מחכים לנו', working: 'בתפעול', handled: 'הסתיימו' }
/** `inStage`: the team has marked one of its own stages on the form. */
export function filterOf(state: OpsFormState, inStage = false): Exclude<OpsFilter, 'all'> {
  if (state === 'handled') return 'handled'
  if (inStage) return 'working'
  return state === 'submitted' ? 'submitted' : 'waiting'
}

// ── the questions staff may save ─────────────────────────────────────────

const TYPES: OpsQuestionType[] = ['text', 'textarea', 'date', 'choice', 'banners', 'files']
const ONE_OF_A_KIND: OpsQuestionType[] = ['banners', 'files']

/** Validates a question list from the settings screen or the send drawer. Null = refuse the save. */
export function cleanQuestions(raw: unknown): OpsQuestion[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_QUESTIONS) return null
  const out: OpsQuestion[] = []
  const ids = new Set<string>()
  for (const item of raw as Record<string, unknown>[]) {
    if (!item || typeof item !== 'object') return null
    const type = item.type as OpsQuestionType
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, TEXT_LIMIT) : ''
    if (!TYPES.includes(type) || !label) return null
    if (ONE_OF_A_KIND.includes(type) && out.some((q) => q.type === type)) return null
    const builtIn = typeof item.id === 'string' && /^[a-z][a-z0-9_]{1,40}$/.test(item.id) && !(item.id in PREFILL) && !ids.has(item.id)
    const id = builtIn ? (item.id as string) : `q_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
    ids.add(id)
    const question: OpsQuestion = { id, type, label, required: item.required === true && type !== 'files', enabled: item.enabled !== false }
    if (typeof item.help === 'string' && item.help.trim()) question.help = item.help.trim().slice(0, 300)
    if (!builtIn || item.custom === true) question.custom = true
    if (type === 'choice') {
      const options = [...new Set((Array.isArray(item.options) ? item.options : []).filter((o): o is string => typeof o === 'string').map((o) => o.trim().slice(0, 60)).filter((o) => o && o !== OTHER))]
      if (options.length === 0) return null
      question.options = options.slice(0, 40)
      question.allowOther = item.allowOther === true
    }
    if ((type === 'text' || type === 'textarea') && typeof item.maxLength === 'number' && item.maxLength > 0) question.maxLength = Math.min(Math.floor(item.maxLength), AREA_LIMIT)
    const hours = item.hours as unknown
    if (type === 'date' && Array.isArray(hours) && hours.length === 2 && hours.every((h) => Number.isInteger(h) && h >= 0 && h <= 23) && hours[0] <= hours[1]) question.hours = [hours[0], hours[1]]
    out.push(question)
  }
  return out
}

// ── files ────────────────────────────────────────────────────────────────

/**
 * Artwork, documents and sheets. No SVG or HTML (they can carry script) and
 * nothing executable; every download is served as an attachment regardless.
 */
const ALLOWED_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'pdf', 'ai', 'eps', 'psd', 'tif', 'tiff', 'zip', 'xlsx', 'xls', 'csv', 'docx', 'doc', 'pptx', 'ppt', 'txt', 'mp4', 'mov']

export function fileExt(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}
export function fileAllowed(name: string): boolean {
  return ALLOWED_EXT.includes(fileExt(name))
}
export const FILE_ACCEPT = ALLOWED_EXT.map((e) => `.${e}`).join(',')
