/**
 * Views of the operations list, the way the CRM has them: which columns, in
 * which order, which forms, sorted how. Saved by name, for oneself or for the
 * whole team. Pure: the browser applies a view to the rows it already has.
 */

export type OpsColumnKey =
  | 'customer' | 'quote' | 'contact' | 'order' | 'phone' | 'email' | 'state' | 'distribution' | 'event' | 'banners' | 'greeting' | 'notes'
  | 'internalNote' | 'sent' | 'submitted' | 'sender' | 'manager' | 'files' | 'activity' | 'nextReminder'

export const COLUMN_LABELS: Record<OpsColumnKey, string> = {
  customer: 'לקוח',
  quote: 'הצעת מחיר',
  contact: 'איש קשר',
  order: 'הזמנה',
  phone: 'טלפון',
  email: 'מייל',
  state: 'מצב',
  distribution: 'הפצה',
  event: 'אירוע',
  banners: 'באנרים',
  greeting: 'ברכה',
  notes: 'הערות הלקוח',
  internalNote: 'הערה פנימית',
  sent: 'נשלח ללקוח',
  submitted: 'הלקוח סיים',
  sender: 'שלח',
  manager: 'מנהל תיק',
  files: 'קבצים',
  activity: 'פעילות אחרונה',
  nextReminder: 'תזכורת הבאה',
}
export const ALL_COLUMNS = Object.keys(COLUMN_LABELS) as OpsColumnKey[]
export const DEFAULT_COLUMNS: OpsColumnKey[] = ['customer', 'quote', 'state', 'distribution', 'event', 'banners', 'sent', 'sender', 'manager', 'files', 'activity']

export type DistributionWindow = 'today' | 'tomorrow' | 'this_week' | 'next_week' | 'this_month' | 'past' | 'unset'
export const DISTRIBUTION_WINDOWS: Record<DistributionWindow, string> = {
  today: 'היום',
  tomorrow: 'מחר',
  this_week: 'השבוע',
  next_week: 'השבוע הבא',
  this_month: 'החודש',
  past: 'עבר',
  unset: 'עוד לא נקבע',
}
export type BannersFilter = 'xtra' | 'customer' | 'no' | 'unset'
export const BANNERS_FILTERS: Record<BannersFilter, string> = { xtra: 'XTRA מכינה', customer: 'הלקוח מכין', no: 'לא צריך', unset: 'עוד לא ענה' }

export type OpsViewFilters = {
  /** Built-in states ('draft', 'sent', 'opened', 'filling', 'submitted', 'handled') and the team's stages as 'stage:<id>'. */
  states?: string[]
  managers?: string[]
  senders?: string[]
  events?: string[]
  banners?: BannersFilter[]
  distribution?: DistributionWindow[]
}
export type OpsViewSort = 'newest' | 'distribution' | 'activity'
export type OpsViewDefinition = { columns: OpsColumnKey[]; filters: OpsViewFilters; sort: OpsViewSort }
export const DEFAULT_VIEW: OpsViewDefinition = { columns: DEFAULT_COLUMNS, filters: {}, sort: 'newest' }

/** What a view needs to know about a row. A subset of the list row, so this file stays free of the server's types. */
export type ViewRow = {
  state: string
  stageId: string | null
  accountManager: string | null
  sentBy: string
  eventType: string | null
  bannersMaker: BannersFilter
  distribution: { date: string | null; hour: string | null } | null
  createdAt: string
  lastActivityAt: string
}

const strings = (raw: unknown, max = 50) =>
  Array.isArray(raw) ? [...new Set(raw.filter((v): v is string => typeof v === 'string').map((v) => v.trim().slice(0, 120)).filter(Boolean))].slice(0, max) : undefined
const pick = <T extends string>(raw: unknown, allowed: readonly T[]) => strings(raw)?.filter((v): v is T => (allowed as readonly string[]).includes(v))

/** A definition from the browser, cleaned. Anything unknown is dropped; an empty result is still a valid view. */
export function cleanViewDefinition(raw: unknown): OpsViewDefinition {
  const d = (raw ?? {}) as { columns?: unknown; filters?: Record<string, unknown>; sort?: unknown }
  const columns = pick(d.columns, ALL_COLUMNS)
  const f = d.filters ?? {}
  const filters: OpsViewFilters = {}
  const states = strings(f.states)?.filter((s) => /^(draft|sent|opened|filling|submitted|handled|stage:[a-z0-9_]{2,40})$/.test(s))
  if (states?.length) filters.states = states
  for (const key of ['managers', 'senders', 'events'] as const) {
    const list = strings(f[key])
    if (list?.length) filters[key] = list
  }
  const banners = pick(f.banners, Object.keys(BANNERS_FILTERS) as BannersFilter[])
  if (banners?.length) filters.banners = banners
  const distribution = pick(f.distribution, Object.keys(DISTRIBUTION_WINDOWS) as DistributionWindow[])
  if (distribution?.length) filters.distribution = distribution
  const sort: OpsViewSort = d.sort === 'distribution' || d.sort === 'activity' ? d.sort : 'newest'
  return { columns: columns?.length ? columns : DEFAULT_COLUMNS, filters, sort }
}

/** 'YYYY-MM-DD' of a moment in Israel, and of days around it. */
const israelDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const addDays = (day: string, n: number) => {
  const [y, m, dd] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10)
}

function inWindow(date: string | null, window: DistributionWindow, now: Date): boolean {
  if (window === 'unset') return !date
  if (!date) return false
  const today = israelDay(now)
  // Weeks run Sunday to Saturday, as in Israel.
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay()
  const weekStart = addDays(today, -weekday)
  switch (window) {
    case 'today':
      return date === today
    case 'tomorrow':
      return date === addDays(today, 1)
    case 'this_week':
      return date >= weekStart && date <= addDays(weekStart, 6)
    case 'next_week':
      return date >= addDays(weekStart, 7) && date <= addDays(weekStart, 13)
    case 'this_month':
      return date.slice(0, 7) === today.slice(0, 7)
    case 'past':
      return date < today
  }
}

/** The rows a view shows, in its order. Within one filter the choices are "any of"; between filters, "all of". */
export function applyView<T extends ViewRow>(rows: T[], view: OpsViewDefinition, now = new Date()): T[] {
  const f = view.filters
  const out = rows.filter((row) => {
    if (f.states?.length) {
      // A form in one of the team's stages is in that stage, not "הושלם": the same word the list shows.
      const shown = row.stageId && row.state !== 'handled' ? `stage:${row.stageId}` : row.state
      if (!f.states.includes(shown)) return false
    }
    if (f.managers?.length && !f.managers.includes(row.accountManager ?? '')) return false
    if (f.senders?.length && !f.senders.includes(row.sentBy)) return false
    if (f.events?.length && !f.events.includes(row.eventType ?? '')) return false
    if (f.banners?.length && !f.banners.includes(row.bannersMaker)) return false
    if (f.distribution?.length && !f.distribution.some((w) => inWindow(row.distribution?.date ?? null, w, now))) return false
    return true
  })
  if (view.sort === 'distribution') {
    // Soonest first; a form with no date yet goes last. Plain string order: these keys are ISO dates and hours.
    const key = (r: T) => (r.distribution?.date ? `${r.distribution.date} ${r.distribution.hour ?? '99'}` : null)
    return [...out].sort((a, b) => {
      const ka = key(a)
      const kb = key(b)
      return ka === kb ? 0 : ka === null ? 1 : kb === null ? -1 : ka < kb ? -1 : 1
    })
  }
  if (view.sort === 'activity') return [...out].sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
  return [...out].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
