import { and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import {
  DEFAULT_QUESTIONS,
  MAX_FILE_BYTES,
  MAX_FILES,
  cleanQuestions,
  fileAllowed,
  fileExt,
  filterOf,
  formatAnswer,
  mergeAnswers,
  missingAnswers,
  STATE_LABELS,
  opsFormState,
  progressOf,
  visibleQuestions,
  type OpsAnswers,
  type OpsFilter,
  type OpsFormState,
  type OpsQuestion,
  DEFAULT_STAGES,
  DISTRIBUTION_HOURS,
  cleanStages,
  currentStage,
  dateOf,
  hourOf,
  type OpsStage,
  type StageMark,
  type BannersAnswer,
} from '@/lib/ops-form'
import { toIsraeliNationalFormat } from '@/lib/phone'
import { generateToken } from '@/server/auth/tokens'
import { ForbiddenError, type StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import { FireberryProvider } from '@/server/crm/fireberry'
import { crmOrganization } from '@/server/crm/organization'
import { background } from '@/server/http/background'
import { publicBaseUrl } from '@/server/http/public-url'
import { contactPointsOf, normalizeContacts, type ContactPoints } from '@/server/invitations/invitations'
import { log } from '@/server/log'
import { brandFor } from '@/server/mail/brand'
import { renderEmail } from '@/server/mail/render'
import { NoticeEmail } from '@/server/mail/templates'
import { dispatch, humanize, type DispatchChannel } from '@/server/messaging/dispatch'
import { deliveryReportUrl } from '@/server/notifications/delivery-report'
import { InforuEmailProvider, InforuSmsProvider } from '@/server/notifications/inforu'
import { getStorage, presignUpload } from '@/server/storage/blob'

/**
 * Operations forms. Each one rides on a `project_leads` row in a hidden
 * context (the same device as 'direct_signing'), so sending — several
 * addresses, the WhatsApp hand-off, the 24h cooldown, the do-not-contact
 * list, the send history — is the existing dispatcher, not a second one.
 */
export const OPS_FORMS_KEY = 'ops_forms'
export const OPS_EVENTS = ['ops_form', 'ops_form_reminder'] as const
/** Automatic reminders: this many days after the first send, then no more. */
export const REMINDER_DAYS = [2, 4]
const AUTO_PREFIX = 'opsauto'
const DAY = 24 * 60 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Form = typeof schema.opsForms.$inferSelect
const questionsOf = (form: Pick<Form, 'questions'>) => (Array.isArray(form.questions) ? (form.questions as OpsQuestion[]) : DEFAULT_QUESTIONS)
const answersOf = (form: Pick<Form, 'answers'>) => (form.answers && typeof form.answers === 'object' ? (form.answers as OpsAnswers) : {})
const text = (value: unknown, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null)
/** The name and order to show staff: what they filled in, else what the customer answered. */
const shown = (form: Form) => ({
  customerName: form.customerName ?? text(answersOf(form).customerName),
  orderNumber: form.orderNumber ?? text(answersOf(form).orderNumber),
})
export const linkOf = (token: string) => `${publicBaseUrl()}/o/${token}`

// ── settings ─────────────────────────────────────────────────────────────

export type OpsFormConfig = { questions: OpsQuestion[]; recipients: string[]; stages: OpsStage[] }
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function getOpsConfig(organizationId: string): Promise<OpsFormConfig> {
  const [org] = await getDb().select({ config: schema.organizations.opsFormConfig }).from(schema.organizations).where(eq(schema.organizations.id, organizationId)).limit(1)
  const raw = (org?.config ?? {}) as { questions?: unknown; recipients?: unknown; stages?: unknown }
  return {
    // A distribution date saved before it had an hour gets one: the hour is part of the question now.
    questions: (cleanQuestions(raw.questions) ?? DEFAULT_QUESTIONS).map((q) => (q.id === 'distribution_date' && q.type === 'date' && !q.hours ? { ...q, hours: DISTRIBUTION_HOURS, help: DEFAULT_QUESTIONS.find((d) => d.id === q.id)?.help ?? q.help } : q)),
    recipients: Array.isArray(raw.recipients) ? raw.recipients.filter((r): r is string => typeof r === 'string') : [],
    stages: raw.stages === undefined ? DEFAULT_STAGES : (cleanStages(raw.stages) ?? DEFAULT_STAGES),
  }
}

export async function saveOpsConfig(session: StaffSession, input: { questions?: unknown; recipients?: unknown; stages?: unknown }): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!session.isAdmin) throw new ForbiddenError()
  const questions = cleanQuestions(input.questions)
  if (!questions) return { ok: false, message: 'רשימת השאלות אינה תקינה. לכל שאלה צריך להיות נוסח.' }
  const list = Array.isArray(input.recipients) ? input.recipients : []
  const recipients = [...new Set(list.filter((r): r is string => typeof r === 'string').map((r) => r.trim().toLowerCase()).filter(Boolean))]
  const bad = recipients.find((r) => !EMAIL.test(r))
  if (bad) return { ok: false, message: `כתובת המייל ${bad} אינה תקינה.` }
  if (recipients.length > 20) return { ok: false, message: 'אפשר עד 20 כתובות.' }
  const stages = input.stages === undefined ? (await getOpsConfig(session.organizationId)).stages : cleanStages(input.stages)
  if (!stages) return { ok: false, message: 'רשימת השלבים אינה תקינה. לכל שלב צריך שם, בלי כפילויות, ועד 10 שלבים.' }
  await getDb().update(schema.organizations).set({ opsFormConfig: { questions, recipients, stages } }).where(eq(schema.organizations.id, session.organizationId))
  return { ok: true }
}

// ── create / read / update ───────────────────────────────────────────────

async function opsGroup(session: StaffSession): Promise<string> {
  const db = getDb()
  const find = () =>
    db.select({ id: schema.groups.id }).from(schema.groups).where(and(eq(schema.groups.organizationId, session.organizationId), eq(schema.groups.systemKey, OPS_FORMS_KEY))).limit(1)
  const [existing] = await find()
  if (existing) return existing.id
  const [created] = await db
    .insert(schema.groups)
    .values({ organizationId: session.organizationId, name: 'טפסי תפעול', createdBy: session.userId, campaignKind: 'signature', goal: 'inquiries', entryMethod: 'audience', systemKey: OPS_FORMS_KEY })
    .onConflictDoNothing()
    .returning({ id: schema.groups.id })
  return created?.id ?? (await find())[0].id
}

export type OpsFormInput = { operationId?: unknown; externalRef?: unknown; customerName?: unknown; orderNumber?: unknown; contactName?: unknown; phones?: unknown; emails?: unknown; questions?: unknown; autoReminders?: unknown }

const leadContact = (points: ContactPoints, name: string | null) => ({
  phone: points.phones[0] ?? null,
  email: points.emails[0] ?? null,
  data: { name: name ?? '', phone: points.phones[0] ?? null, email: points.emails[0] ?? null, ...(points.phones.length > 1 ? { phones: points.phones } : {}), ...(points.emails.length > 1 ? { emails: points.emails } : {}) },
})

export async function createOpsForm(session: StaffSession, input: OpsFormInput): Promise<{ ok: true; id: string; link: string } | { ok: false; message: string }> {
  const contacts = normalizeContacts({ phones: input.phones ?? [], emails: input.emails ?? [] })
  if (!contacts.ok) return contacts
  const questions = input.questions === undefined ? (await getOpsConfig(session.organizationId)).questions : cleanQuestions(input.questions)
  // The CRM key is global: only the CRM's own organisation may link a form to a CRM record.
  const ref = cleanRef(input.externalRef) && (await crmOrganization()) === session.organizationId ? cleanRef(input.externalRef) : null
  if (!questions) return { ok: false, message: 'רשימת השאלות אינה תקינה.' }
  const customerName = text(input.customerName)
  const contactName = text(input.contactName)
  const token = generateToken()
  const db = getDb()
  const groupId = await opsGroup(session)
  // One press, one form: a retry or a double click finds the form the first press made.
  const idempotencyKey = typeof input.operationId === 'string' && /^[A-Za-z0-9:_-]{8,120}$/.test(input.operationId) ? `ops:${input.operationId}` : null
  const already = async () => {
    if (!idempotencyKey) return null
    const [row] = await db
      .select({ id: schema.opsForms.id, token: schema.opsForms.token })
      .from(schema.opsForms)
      .innerJoin(schema.projectLeads, eq(schema.projectLeads.id, schema.opsForms.leadId))
      .where(and(eq(schema.projectLeads.groupId, groupId), eq(schema.projectLeads.idempotencyKey, idempotencyKey)))
      .limit(1)
    return row ? { ok: true as const, id: row.id, link: linkOf(row.token) } : null
  }
  const before = await already()
  if (before) return before
  const made = await db.transaction(async (tx) => {
    const [lead] = await tx
      .insert(schema.projectLeads)
      .values({ organizationId: session.organizationId, groupId, status: 'invited', source: 'invitation', invitedBy: session.userId, lastActivityAt: new Date(), idempotencyKey, ...leadContact(contacts.points, contactName ?? customerName) })
      .onConflictDoNothing()
      .returning({ id: schema.projectLeads.id })
    if (!lead) return null
    const [form] = await tx
      .insert(schema.opsForms)
      .values({
        organizationId: session.organizationId,
        leadId: lead.id,
        token,
        customerName,
        orderNumber: text(input.orderNumber, 60),
        contactName,
        questions,
        autoReminders: input.autoReminders !== false,
        externalRef: ref,
        createdBy: session.userId,
      })
      .returning({ id: schema.opsForms.id })
    return { ok: true as const, id: form.id, link: linkOf(token) }
  })
  if (made && ref) await background(() => rememberAccountManager(made.id))
  return made ?? (await already()) ?? { ok: false, message: 'הטופס לא נשמר. נסו שוב.' }
}

/** The quote's owner in the CRM: the salesperson who manages this customer. Read from the CRM by us, never taken from the browser. */
export type AccountManager = { name: string; email: string | null }
type CrmReader = Pick<FireberryProvider, 'isConfigured' | 'getRecord' | 'queryRecords'>

const within = <T,>(ms: number, work: Promise<T>) => Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms))])

export async function rememberAccountManager(formId: string, crm: CrmReader = new FireberryProvider()): Promise<AccountManager | null> {
  try {
    const [row] = await getDb().select({ ref: schema.opsForms.externalRef, leadId: schema.opsForms.leadId, data: schema.projectLeads.data }).from(schema.opsForms).innerJoin(schema.projectLeads, eq(schema.projectLeads.id, schema.opsForms.leadId)).where(eq(schema.opsForms.id, formId)).limit(1)
    if (!row?.ref || !crm.isConfigured()) return null
    const quote = await within(8000, crm.getRecord(CRM_ORDER_OBJECT, row.ref))
    const ownerId = quote?.ownerid
    if (typeof ownerId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(ownerId)) return null
    const { rows } = await within(8000, crm.queryRecords({ objectType: 9, fields: ['fullname', 'username', 'emailaddress1'], pageNumber: 1, pageSize: 1, query: `(crmuserid = '${ownerId}')` }))
    const person = rows[0]
    const email = [person?.emailaddress1, person?.username].find((v): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()))
    const name = typeof person?.fullname === 'string' && person.fullname.trim() ? person.fullname.trim() : typeof quote?.owneridname === 'string' ? quote.owneridname.trim() : null
    if (!name) return null
    const manager: AccountManager = { name, email: email?.trim().toLowerCase() ?? null }
    await getDb().update(schema.projectLeads).set({ data: { ...(row.data as Record<string, unknown>), accountManager: manager } }).where(eq(schema.projectLeads.id, row.leadId))
    return manager
  } catch (error) {
    log.warn('ops form: account manager not read', { formId, error: String(error) })
    return null
  }
}

const managerOf = (data: unknown): AccountManager | null => {
  const m = (data as { accountManager?: { name?: unknown; email?: unknown } } | null)?.accountManager
  return m && typeof m.name === 'string' ? { name: m.name, email: typeof m.email === 'string' ? m.email : null } : null
}

/** A CRM record id: a GUID in Fireberry. Anything else is dropped rather than stored. */
export const cleanRef = (value: unknown): string | null => (typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value.toUpperCase() : null)

/** The quote object in Fireberry, where an order's operations form is shown. */
const CRM_ORDER_OBJECT = 13

/**
 * Writes the form's state onto the CRM record it was sent from, so the CRM's
 * own lists can filter by it. Best-effort: the form is the truth, and a CRM
 * that is down or reconfigured must never fail a customer's save.
 */
export async function pushCrmState(formId: string, crm: Pick<FireberryProvider, 'isConfigured' | 'updateRecord'> = new FireberryProvider()): Promise<void> {
  const field = process.env.FIREBERRY_OPS_STATUS_FIELD
  try {
    const [form] = await getDb().select().from(schema.opsForms).where(eq(schema.opsForms.id, formId)).limit(1)
    if (!form?.externalRef) return
    const sends = await sendsOf([form.leadId])
    const state = opsFormState({ ...form, sentAt: sends.find(delivered)?.sentAt })
    const label = (state !== 'handled' && currentStage(form.stageHistory)?.label) || STATE_LABELS[state]
    if (!field || !crm.isConfigured()) return log.info('ops form: crm state not written (not configured)', { formId, label })
    const written = await within(8000, crm.updateRecord(CRM_ORDER_OBJECT, form.externalRef, { [field]: label }))
    if (!written) log.warn('ops form: crm refused the state', { formId, label, field })
  } catch (error) {
    log.error('ops form: crm state failed', { formId, error: String(error) })
  }
}

/** After a WhatsApp send is confirmed or denied: the CRM field follows, when that send belonged to an operations form. */
export async function pushCrmStateForSend(session: StaffSession, sendId: string): Promise<void> {
  if (!UUID.test(sendId)) return
  const [row] = await getDb()
    .select({ formId: schema.opsForms.id })
    .from(schema.messageSends)
    .innerJoin(schema.opsForms, eq(schema.opsForms.leadId, schema.messageSends.leadId))
    .where(and(eq(schema.messageSends.id, sendId), eq(schema.messageSends.organizationId, session.organizationId)))
    .limit(1)
  if (row) await background(() => pushCrmState(row.formId))
}

async function ownedForm(session: StaffSession, id: string): Promise<Form | null> {
  if (!UUID.test(id)) return null
  const [form] = await getDb().select().from(schema.opsForms).where(and(eq(schema.opsForms.id, id), eq(schema.opsForms.organizationId, session.organizationId), isNull(schema.opsForms.archivedAt))).limit(1)
  return form ?? null
}

type SendRow = { leadId: string | null; channel: string; event: string; recipient: string; ok: boolean; error: string | null; manualState: string | null; attemptKey: string | null; sentAt: Date; sentBy: string | null }
/** A send that reached, or may have reached, the customer. A WhatsApp chat the rep opened counts; one they said they did not send does not. */
const delivered = (s: SendRow) => (s.channel === 'whatsapp' ? s.manualState !== 'not_sent' : s.ok)
const isAuto = (s: SendRow) => Boolean(s.attemptKey?.startsWith(`${AUTO_PREFIX}:`))

async function sendsOf(leadIds: string[]): Promise<SendRow[]> {
  if (leadIds.length === 0) return []
  const s = schema.messageSends
  return getDb()
    .select({ leadId: s.leadId, channel: s.channel, event: s.event, recipient: s.recipient, ok: s.ok, error: s.error, manualState: s.manualState, attemptKey: s.attemptKey, sentAt: s.sentAt, sentBy: s.sentBy })
    .from(s)
    .where(and(inArray(s.leadId, leadIds), inArray(s.event, [...OPS_EVENTS])))
    .orderBy(s.sentAt)
}

/** When the next automatic reminder is due, or null when there is none to come. */
export function nextReminderAt(form: Pick<Form, 'autoReminders' | 'submittedAt' | 'handledAt'>, sends: SendRow[], reachable: boolean): Date | null {
  if (!form.autoReminders || form.submittedAt || form.handledAt || !reachable) return null
  const first = sends.find(delivered)
  const done = sends.filter((s) => isAuto(s) && delivered(s)).length
  if (!first || done >= REMINDER_DAYS.length) return null
  return new Date(first.sentAt.getTime() + REMINDER_DAYS[done] * DAY)
}

export type OpsFormRow = {
  id: string
  customerName: string | null
  orderNumber: string | null
  contactName: string | null
  state: OpsFormState
  progress: { done: number; total: number }
  lastActivityAt: string
  note: string | null
  nextReminderAt: string | null
  sentBy: string
  /** When the form first reached the customer. */
  sentAt: string | null
  /** The quote's owner in the CRM, when the form was sent from a quote. */
  accountManager: string | null
  /** The team's current stage ("נראות נשלחה"…), when one is marked and the form is not finished. */
  stage: string | null
  /** When the customer wants the gift sent to their employees: 'YYYY-MM-DD' and 'HH:00', as answered. */
  distribution: { date: string | null; hour: string | null } | null
  eventType: string | null
  banners: string | null
  /** For filtering by who prepares the banners. */
  bannersMaker: 'xtra' | 'customer' | 'no' | 'unset'
  stageId: string | null
  /** The Fireberry quote the form was sent from, to link back to it. */
  quoteId: string | null
  createdAt: string
  submittedAt: string | null
  phone: string | null
  email: string | null
  greeting: string | null
  notes: string | null
  internalNote: string | null
  fileCount: number
  reachable: boolean
}

const makerOf = (answer: unknown): OpsFormRow['bannersMaker'] => {
  const a = (answer ?? null) as BannersAnswer | null
  return a?.needed === 'no' ? 'no' : a?.needed === 'yes' && (a.maker === 'xtra' || a.maker === 'customer') ? a.maker : 'unset'
}

const answerText = (form: Form, id: string): string | null => {
  const question = questionsOf(form).find((q) => q.id === id)
  const value = question ? formatAnswer(question, answersOf(form)[id]) : ''
  return value || null
}

function describe(form: Form, sends: SendRow[], state: OpsFormState): string | null {
  const reminders = sends.filter((s) => s.event === 'ops_form_reminder' && delivered(s)).length
  if (state === 'submitted' && form.lastCustomerEditAt && form.lastCustomerEditAt > (form.submittedAt ?? new Date(0))) return 'הלקוח תיקן אחרי השליחה'
  if (state === 'opened') return form.openCount > 1 ? `נפתח ${form.openCount} פעמים, לא מולא` : 'נפתח, לא מולא'
  if (state === 'sent') return reminders > 0 ? `עוד לא נפתח · ${reminders === 1 ? 'תזכורת אחת נשלחה' : `${reminders} תזכורות נשלחו`}` : 'עוד לא נפתח'
  return null
}

/** The values a view can filter by, across every form (not only the ones on screen). */
export type OpsChoices = { managers: string[]; senders: string[]; events: string[] }

export async function listOpsForms(session: StaffSession, filter: OpsFilter = 'all', externalRef?: string | null): Promise<{ rows: OpsFormRow[]; counts: Record<OpsFilter, number>; choices: OpsChoices }> {
  const db = getDb()
  // ponytail: one page of 500, newest first. Add paging when a team passes that.
  const forms = await db
    .select({ form: schema.opsForms, lead: { phone: schema.projectLeads.phone, email: schema.projectLeads.email, data: schema.projectLeads.data }, sender: schema.users.name })
    .from(schema.opsForms)
    .innerJoin(schema.projectLeads, eq(schema.projectLeads.id, schema.opsForms.leadId))
    .innerJoin(schema.users, eq(schema.users.id, schema.opsForms.createdBy))
    .where(and(eq(schema.opsForms.organizationId, session.organizationId), isNull(schema.opsForms.archivedAt), externalRef ? sql`lower(${schema.opsForms.externalRef}) = lower(${externalRef})` : undefined))
    .orderBy(desc(schema.opsForms.createdAt))
    .limit(500)
  const ids = forms.map((f) => f.form.id)
  const [sends, files] = await Promise.all([
    sendsOf(forms.map((f) => f.form.leadId)),
    ids.length
      ? db.select({ formId: schema.opsFormFiles.formId, n: sql<number>`count(*)::int` }).from(schema.opsFormFiles).where(and(inArray(schema.opsFormFiles.formId, ids), isNull(schema.opsFormFiles.removedAt))).groupBy(schema.opsFormFiles.formId)
      : [],
  ])
  const fileCount = new Map(files.map((f) => [f.formId, f.n]))
  const counts: Record<OpsFilter, number> = { all: forms.length, waiting: 0, submitted: 0, working: 0, handled: 0 }
  const seen = { managers: new Set<string>(), senders: new Set<string>(), events: new Set<string>() }
  const rows: OpsFormRow[] = []
  for (const { form, lead, sender } of forms) {
    const mine = sends.filter((s) => s.leadId === form.leadId)
    const state = opsFormState({ ...form, sentAt: mine.find(delivered)?.sentAt })
    const stage = state === 'handled' ? null : currentStage(form.stageHistory)
    const bucket = filterOf(state, Boolean(stage))
    counts[bucket]++
    seen.senders.add(sender)
    const manager = managerOf(lead.data)?.name
    if (manager) seen.managers.add(manager)
    const event = answerText(form, 'event_type')
    if (event) seen.events.add(event)
    if (filter !== 'all' && bucket !== filter) continue
    const when = answersOf(form).distribution_date
    const questions = visibleQuestions({ ...form, questions: questionsOf(form) })
    const reachable = Boolean(lead.phone || lead.email)
    const stamps = [form.createdAt, form.lastOpenedAt, form.startedAt, form.submittedAt, form.lastCustomerEditAt, form.handledAt, mine.at(-1)?.sentAt].filter((d): d is Date => Boolean(d))
    rows.push({
      id: form.id,
      ...shown(form),
      contactName: form.contactName,
      state,
      progress: progressOf(questions, answersOf(form)),
      lastActivityAt: new Date(Math.max(...stamps.map((d) => d.getTime()))).toISOString(),
      note: describe(form, mine, state),
      nextReminderAt: nextReminderAt(form, mine, reachable)?.toISOString() ?? null,
      sentBy: sender,
      sentAt: mine.find(delivered)?.sentAt.toISOString() ?? null,
      accountManager: managerOf(lead.data)?.name ?? null,
      stage: stage?.label ?? null,
      distribution: when ? { date: dateOf(when), hour: hourOf(when) } : null,
      eventType: answerText(form, 'event_type'),
      banners: answerText(form, 'banners'),
      bannersMaker: makerOf(answersOf(form).banners),
      stageId: stage?.stageId ?? null,
      quoteId: form.externalRef,
      createdAt: form.createdAt.toISOString(),
      submittedAt: form.submittedAt?.toISOString() ?? null,
      phone: lead.phone,
      email: lead.email,
      greeting: answerText(form, 'greeting'),
      notes: answerText(form, 'notes'),
      internalNote: form.internalNote,
      fileCount: fileCount.get(form.id) ?? 0,
      reachable,
    })
  }
  // Forms sent from a quote whose account manager is not known yet: asked for now, shown on the next look.
  const unknownManagers = forms.filter((f) => f.form.externalRef && !managerOf(f.lead.data)).slice(0, 5)
  if (unknownManagers.length) await background(() => Promise.all(unknownManagers.map((f) => rememberAccountManager(f.form.id))))
  const sorted = (set: Set<string>) => [...set].sort((a, b) => a.localeCompare(b, 'he'))
  return { rows, counts, choices: { managers: sorted(seen.managers), senders: sorted(seen.senders), events: sorted(seen.events) } }
}

export type OpsFormCard = OpsFormRow & {
  link: string
  phones: string[]
  emails: string[]
  questions: OpsQuestion[]
  autoReminders: boolean
  internalNote: string | null
  prefilled: { customerName: boolean; orderNumber: boolean }
  answers: { id: string; label: string; value: string; removed?: boolean }[]
  missing: string[]
  files: { id: string; fileName: string; sizeBytes: number }[]
  timeline: { at: string; text: string }[]
  /** The stage marked now, and the organisation's stages to choose from. */
  stageId: string | null
  stages: OpsStage[]
}

const CHANNEL_WORD: Record<string, string> = { sms: 'SMS', email: 'מייל', whatsapp: 'וואטסאפ' }

export async function getOpsForm(session: StaffSession, id: string): Promise<OpsFormCard | null> {
  const form = await ownedForm(session, id)
  if (!form) return null
  const db = getDb()
  const [[lead], [sender], sends, files] = await Promise.all([
    db.select({ phone: schema.projectLeads.phone, email: schema.projectLeads.email, data: schema.projectLeads.data }).from(schema.projectLeads).where(eq(schema.projectLeads.id, form.leadId)).limit(1),
    db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, form.createdBy)).limit(1),
    sendsOf([form.leadId]),
    db.select({ id: schema.opsFormFiles.id, fileName: schema.opsFormFiles.fileName, sizeBytes: schema.opsFormFiles.sizeBytes }).from(schema.opsFormFiles).where(and(eq(schema.opsFormFiles.formId, form.id), isNull(schema.opsFormFiles.removedAt))).orderBy(schema.opsFormFiles.uploadedAt),
  ])
  const points = contactPointsOf(lead)
  const all = questionsOf(form)
  const questions = visibleQuestions({ ...form, questions: all })
  const answers = answersOf(form)
  const state = opsFormState({ ...form, sentAt: sends.find(delivered)?.sentAt })
  const reachable = points.phones.length + points.emails.length > 0

  const timeline: { at: Date; text: string }[] = [{ at: form.createdAt, text: `הטופס נוצר (${sender?.name ?? ''})` }]
  for (const s of sends) {
    const what = s.event === 'ops_form_reminder' ? (isAuto(s) ? 'תזכורת אוטומטית' : 'תזכורת') : 'נשלח'
    const how = `ב${CHANNEL_WORD[s.channel] ?? s.channel} אל ${s.channel === 'email' ? s.recipient : (toIsraeliNationalFormat(s.recipient) ?? s.recipient)}`
    if (s.channel === 'whatsapp') timeline.push({ at: s.sentAt, text: s.manualState === 'sent' ? `${what} ${how}` : s.manualState === 'not_sent' ? `וואטסאפ נפתח ולא נשלח (${s.recipient})` : `וואטסאפ נפתח לשליחה (${s.recipient})` })
    else if (s.ok) timeline.push({ at: s.sentAt, text: `${what} ${how}` })
    // The reason, in words: a send that did not arrive must say why on the card, not only in a log.
    else if (s.error !== 'reserved') timeline.push({ at: s.sentAt, text: `${what} ${how}: לא נמסר. ${humanize(s.error)}` })
  }
  if (form.firstOpenedAt) timeline.push({ at: form.firstOpenedAt, text: 'הלקוח פתח את הטופס' })
  if (form.startedAt) timeline.push({ at: form.startedAt, text: 'הלקוח התחיל למלא' })
  if (form.submittedAt) timeline.push({ at: form.submittedAt, text: 'הלקוח שלח את הטופס' })
  if (form.lastCustomerEditAt && form.submittedAt && form.lastCustomerEditAt > form.submittedAt) timeline.push({ at: form.lastCustomerEditAt, text: 'הלקוח תיקן אחרי השליחה' })
  const history = Array.isArray(form.stageHistory) ? (form.stageHistory as StageMark[]) : []
  for (const mark of history) timeline.push({ at: new Date(mark.at), text: mark.stageId ? `שלב: ${mark.label}${mark.by ? ` (${mark.by})` : ''}` : `חזרה ל"הושלם"${mark.by ? ` (${mark.by})` : ''}` })
  if (form.handledAt) timeline.push({ at: form.handledAt, text: 'השליחה בוצעה, סיום תפעול' })
  timeline.sort((a, b) => a.at.getTime() - b.at.getTime())
  const stage = state === 'handled' ? null : currentStage(history)
  const when = answers.distribution_date

  const stamps = timeline.map((t) => t.at.getTime())
  if (form.lastOpenedAt) stamps.push(form.lastOpenedAt.getTime())
  return {
    id: form.id,
    accountManager: managerOf(lead?.data)?.name ?? null,
    ...shown(form),
    contactName: form.contactName,
    state,
    progress: progressOf(questions, answers),
    lastActivityAt: new Date(Math.max(...stamps)).toISOString(),
    note: describe(form, sends, state),
    nextReminderAt: nextReminderAt(form, sends, reachable)?.toISOString() ?? null,
    sentBy: sender?.name ?? '',
    sentAt: sends.find(delivered)?.sentAt.toISOString() ?? null,
    stage: stage?.label ?? null,
    stageId: stage?.stageId ?? null,
    stages: (await getOpsConfig(form.organizationId)).stages,
    distribution: when ? { date: dateOf(when), hour: hourOf(when) } : null,
    eventType: answerText(form, 'event_type'),
    banners: answerText(form, 'banners'),
    bannersMaker: makerOf(answers.banners),
    quoteId: form.externalRef,
    createdAt: form.createdAt.toISOString(),
    submittedAt: form.submittedAt?.toISOString() ?? null,
    phone: points.phones[0] ?? null,
    email: points.emails[0] ?? null,
    greeting: answerText(form, 'greeting'),
    notes: answerText(form, 'notes'),
    fileCount: files.length,
    reachable,
    link: linkOf(form.token),
    phones: points.phones,
    emails: points.emails,
    questions: all,
    autoReminders: form.autoReminders,
    internalNote: form.internalNote,
    prefilled: { customerName: Boolean(form.customerName), orderNumber: Boolean(form.orderNumber) },
    answers: [
      ...questions.filter((q) => q.type !== 'files' && !['customerName', 'orderNumber'].includes(q.id)).map((q) => ({ id: q.id, label: q.label, value: formatAnswer(q, answers[q.id]) })),
      // An answer to a question that was later switched off is kept, and said to be so.
      ...all.filter((q) => !q.enabled && q.type !== 'files' && answers[q.id] !== undefined).map((q) => ({ id: q.id, label: q.label, value: formatAnswer(q, answers[q.id]), removed: true })),
    ],
    missing: missingAnswers(questions, answers),
    files,
    timeline: timeline.map((t) => ({ at: t.at.toISOString(), text: t.text })),
  }
}

export async function updateOpsForm(session: StaffSession, id: string, patch: OpsFormInput & { internalNote?: unknown }): Promise<{ ok: true } | { ok: false; message: string }> {
  const form = await ownedForm(session, id)
  if (!form) return { ok: false, message: 'הטופס לא נמצא.' }
  const set: Partial<typeof schema.opsForms.$inferInsert> = { updatedAt: new Date() }
  if ('customerName' in patch) set.customerName = text(patch.customerName)
  if ('orderNumber' in patch) set.orderNumber = text(patch.orderNumber, 60)
  if ('contactName' in patch) set.contactName = text(patch.contactName)
  if ('internalNote' in patch) set.internalNote = text(patch.internalNote, 2000)
  if ('autoReminders' in patch) set.autoReminders = patch.autoReminders !== false
  if ('questions' in patch) {
    const questions = cleanQuestions(patch.questions)
    if (!questions) return { ok: false, message: 'רשימת השאלות אינה תקינה.' }
    set.questions = questions
  }
  const db = getDb()
  if ('phones' in patch || 'emails' in patch) {
    const contacts = normalizeContacts({ phones: patch.phones ?? [], emails: patch.emails ?? [] })
    if (!contacts.ok) return contacts
    await db.update(schema.projectLeads).set(leadContact(contacts.points, (set.contactName ?? form.contactName ?? set.customerName ?? form.customerName) || null)).where(eq(schema.projectLeads.id, form.leadId))
  }
  await db.update(schema.opsForms).set(set).where(eq(schema.opsForms.id, form.id))
  return { ok: true }
}

/** "טופל" locks the form for the customer; un-marking opens it again. */
export async function setHandled(session: StaffSession, id: string, handled: boolean): Promise<boolean> {
  const form = await ownedForm(session, id)
  if (!form) return false
  await getDb().update(schema.opsForms).set({ handledAt: handled ? new Date() : null, handledBy: handled ? session.userId : null, updatedAt: new Date() }).where(eq(schema.opsForms.id, form.id))
  await background(() => pushCrmState(form.id))
  return true
}

/**
 * The team marks its own stage ("נראות נשלחה"…), or `null` to go back to
 * "הושלם". Kept as a history: who marked what, and when. Does not lock the
 * form; only finishing does.
 */
export async function setStage(session: StaffSession, id: string, stageId: string | null): Promise<{ ok: true } | { ok: false; message: string }> {
  const form = await ownedForm(session, id)
  if (!form) return { ok: false, message: 'הטופס לא נמצא.' }
  if (form.handledAt) return { ok: false, message: 'התפעול של הטופס הזה כבר הסתיים. כדי לשנות שלב, פתחו אותו מחדש.' }
  const { stages } = await getOpsConfig(session.organizationId)
  const stage = stageId === null ? null : stages.find((s) => s.id === stageId)
  if (stageId !== null && !stage) return { ok: false, message: 'השלב הזה לא קיים בהגדרות.' }
  const history = Array.isArray(form.stageHistory) ? (form.stageHistory as StageMark[]) : []
  if ((currentStage(history)?.stageId ?? null) === (stage?.id ?? null)) return { ok: true }
  const mark: StageMark = { stageId: stage?.id ?? null, label: stage?.label ?? null, at: new Date().toISOString(), by: session.name }
  await getDb().update(schema.opsForms).set({ stageHistory: [...history, mark].slice(-50), updatedAt: new Date() }).where(eq(schema.opsForms.id, form.id))
  await background(() => pushCrmState(form.id))
  return { ok: true }
}

// ── sending ──────────────────────────────────────────────────────────────

export type OpsSendResult =
  | { ok: true; sendId: string; state: string; whatsapp?: { sendId: string; url: string; text: string } }
  | { ok: false; message: string; state: string; retryAfter?: number }

type Provider = (message: { to: string; subject: string | null; body: string; html?: string }, meta?: { sendId: string }) => Promise<{ ok: boolean; providerMessageId: string | null; error?: string }>

export async function sendOpsForm(
  session: StaffSession,
  id: string,
  channel: DispatchChannel,
  options: { to?: string | null; attemptKey?: string | null; reminder?: boolean; force?: boolean; provider?: Provider } = {},
): Promise<OpsSendResult> {
  const form = await ownedForm(session, id)
  if (!form) return { ok: false, message: 'הטופס לא נמצא.', state: 'not_found' }
  if (form.handledAt) return { ok: false, message: 'הטופס כבר טופל.', state: 'not_eligible' }
  const [lead] = await getDb().select().from(schema.projectLeads).where(eq(schema.projectLeads.id, form.leadId)).limit(1)
  const points = contactPointsOf(lead)
  const own = channel === 'email' ? points.emails : points.phones
  const to = options.to ?? own[0] ?? null
  if (!to || !own.includes(to)) return { ok: false, message: channel === 'email' ? 'לטופס אין כתובת מייל.' : 'לטופס אין מספר טלפון.', state: 'not_eligible' }

  const link = linkOf(form.token)
  const { orderNumber } = shown(form)
  const hello = form.contactName ? `שלום ${form.contactName}, ` : 'שלום, '
  const order = orderNumber ? ` להזמנה ${orderNumber}` : ''
  const sms = options.reminder
    ? `${hello}תזכורת מ-XTRA: עוד לא קיבלנו את הפרטים${order}. זה לוקח 2 דקות: ${link}`
    : `${hello}כדי שנכין את ההזמנה שלכם ב-XTRA צריך כמה פרטים${order}. זה לוקח 2 דקות: ${link}`
  const title = options.reminder ? `תזכורת: נשארו כמה פרטים${order}` : `כמה פרטים, ואנחנו יוצאים לדרך${order}`
  const body = `${hello}כדי שנכין את ההזמנה שלכם בדיוק כמו שאתם רוצים, נשאר למלא כמה פרטים. מה שתמלאו נשמר לבד, ואפשר לחזור ולהמשיך מתי שנוח.`

  const send: Provider =
    options.provider ??
    ((m, meta) =>
      channel === 'sms'
        ? new InforuSmsProvider().send({ to: m.to, text: m.body, recipientName: form.contactName ?? undefined, deliveryReportUrl: meta ? deliveryReportUrl(meta.sendId) : undefined })
        : new InforuEmailProvider().send({ to: m.to, subject: m.subject ?? '', text: m.body, html: m.html ?? m.body, recipientName: form.contactName ?? undefined }))

  const result = await dispatch({
    session,
    lead: { id: lead.id, organizationId: lead.organizationId, groupId: lead.groupId, agreementId: null, status: lead.status, phone: lead.phone, email: lead.email },
    processStatus: 'invited',
    channel,
    event: options.reminder ? 'ops_form_reminder' : 'ops_form',
    attemptKey: options.attemptKey,
    force: options.force,
    to,
    render: async () => {
      if (channel !== 'email') return { to, subject: null, body: sms }
      const mail = await renderEmail(title, NoticeEmail({ brand: await brandFor({ organizationId: form.organizationId }), title, body, ctaLabel: 'למילוי הפרטים', ctaUrl: link }))
      return { to, subject: mail.subject, body: mail.text, html: mail.html }
    },
    send: channel === 'whatsapp' ? undefined : send,
  }).catch((error) => ({ ok: false as const, state: 'failed' as const, message: error instanceof Error ? error.message : 'השליחה נכשלה.' }))

  if (!result.ok) return { ok: false, message: result.message, state: result.state, ...('retryAfter' in result && result.retryAfter ? { retryAfter: result.retryAfter } : {}) }
  if (!options.reminder) await background(() => pushCrmState(form.id))
  if (channel !== 'whatsapp') return { ok: true, sendId: result.sendId, state: result.state }
  const url = `https://wa.me/${to.replace(/\D/g, '')}?text=${encodeURIComponent(result.body)}`
  return { ok: true, sendId: result.sendId, state: result.state, whatsapp: { sendId: result.sendId, url, text: result.body } }
}

/**
 * The daily job: the automatic reminders that have come due, and the news of
 * corrections a customer saved without pressing "send the update".
 * Runs without a person, so each reminder goes out in the name of the form's sender.
 */
export async function runOpsFormCron(now = new Date(), provider?: Provider): Promise<{ reminders: number; updates: number }> {
  const db = getDb()
  const due = await db
    .select({ form: schema.opsForms, lead: schema.projectLeads, user: schema.users })
    .from(schema.opsForms)
    .innerJoin(schema.projectLeads, eq(schema.projectLeads.id, schema.opsForms.leadId))
    .innerJoin(schema.users, eq(schema.users.id, schema.opsForms.createdBy))
    .where(
      and(
        isNull(schema.opsForms.archivedAt),
        isNull(schema.opsForms.handledAt),
        // Only what this run can act on: a form still inside its reminder window, or a correction not yet announced.
        or(
          and(isNull(schema.opsForms.submittedAt), eq(schema.opsForms.autoReminders, true), gt(schema.opsForms.createdAt, new Date(now.getTime() - (Math.max(...REMINDER_DAYS) + 3) * DAY))),
          sql`${schema.opsForms.lastCustomerEditAt} > coalesce(${schema.opsForms.editNotifiedAt}, ${schema.opsForms.submittedAt})`,
        ),
      ),
    )
  const sends = await sendsOf(due.filter((d) => !d.form.submittedAt && d.form.autoReminders).map((d) => d.form.leadId))
  // Forms sent from a quote before the account manager was known: filled in a few at a time.
  const unknown = await db
    .select({ id: schema.opsForms.id })
    .from(schema.opsForms)
    .innerJoin(schema.projectLeads, eq(schema.projectLeads.id, schema.opsForms.leadId))
    .where(and(isNotNull(schema.opsForms.externalRef), isNull(schema.opsForms.archivedAt), sql`${schema.projectLeads.data}->'accountManager' is null`))
    .limit(20)
  for (const { id } of unknown) await rememberAccountManager(id)
  let reminders = 0
  let updates = 0
  for (const { form, lead, user } of due) {
    if (form.submittedAt) {
      if (form.lastCustomerEditAt && form.lastCustomerEditAt > (form.editNotifiedAt ?? form.submittedAt)) {
        await announce(form, 'updated').catch((error) => log.error('ops form: update mail failed', { formId: form.id, error: String(error) }))
        updates++
      }
      continue
    }
    const mine = sends.filter((s) => s.leadId === form.leadId)
    const at = nextReminderAt(form, mine, Boolean(lead.phone || lead.email))
    if (!at || at > now) continue
    const n = mine.filter((s) => isAuto(s) && delivered(s)).length
    const session: StaffSession = { userId: user.id, organizationId: form.organizationId, email: user.email, name: user.name, isAdmin: false }
    for (const channel of ['sms', 'email'] as const) {
      if (!(channel === 'sms' ? lead.phone : lead.email)) continue
      // The day is in the key: a reminder that failed today is tried again tomorrow instead of being replayed as a failure forever.
      const sent = await sendOpsForm(session, form.id, channel, { reminder: true, attemptKey: `${AUTO_PREFIX}:${form.id}:${n}:${channel}:${now.toISOString().slice(0, 10)}`, provider })
      if (sent.ok && sent.state !== 'duplicate') reminders++
      else log.warn('ops form: automatic reminder not sent', { formId: form.id, channel, state: sent.state })
    }
  }
  return { reminders, updates }
}

// ── the customer's side ──────────────────────────────────────────────────

async function formByToken(token: string): Promise<Form | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null
  const [form] = await getDb().select().from(schema.opsForms).where(and(eq(schema.opsForms.token, token), isNull(schema.opsForms.archivedAt))).limit(1)
  return form ?? null
}

export type PublicOpsForm = {
  customerName: string | null
  orderNumber: string | null
  contactName: string | null
  locked: boolean
  submittedAt: string | null
  /** Corrections saved since the customer last pressed send. */
  unsentChanges: boolean
  questions: OpsQuestion[]
  answers: OpsAnswers
  files: { id: string; fileName: string; sizeBytes: number }[]
  supportPhone: string | null
}

const unsent = (form: Form) => Boolean(form.submittedAt && form.lastCustomerEditAt && form.lastCustomerEditAt > (form.editNotifiedAt ?? form.submittedAt))

export async function publicOpsForm(token: string): Promise<PublicOpsForm | null> {
  const form = await formByToken(token)
  if (!form) return null
  const db = getDb()
  const [files, [org]] = await Promise.all([
    db.select({ id: schema.opsFormFiles.id, fileName: schema.opsFormFiles.fileName, sizeBytes: schema.opsFormFiles.sizeBytes }).from(schema.opsFormFiles).where(and(eq(schema.opsFormFiles.formId, form.id), isNull(schema.opsFormFiles.removedAt))).orderBy(schema.opsFormFiles.uploadedAt),
    db.select({ phone: schema.organizations.phone }).from(schema.organizations).where(eq(schema.organizations.id, form.organizationId)).limit(1),
  ])
  const questions = visibleQuestions({ ...form, questions: questionsOf(form) })
  const all = answersOf(form)
  return {
    customerName: form.customerName,
    orderNumber: form.orderNumber,
    contactName: form.contactName,
    locked: Boolean(form.handledAt),
    submittedAt: form.submittedAt?.toISOString() ?? null,
    unsentChanges: unsent(form),
    questions,
    answers: Object.fromEntries(questions.filter((q) => q.id in all).map((q) => [q.id, all[q.id]])),
    files,
    supportPhone: org?.phone ?? null,
  }
}

/** Called by the page once it is on a person's screen — a link scanner never runs it. */
export async function markOpened(token: string): Promise<void> {
  const form = await formByToken(token)
  if (!form) return
  const now = new Date()
  await getDb().update(schema.opsForms).set({ firstOpenedAt: form.firstOpenedAt ?? now, lastOpenedAt: now, openCount: sql`${schema.opsForms.openCount} + 1` }).where(eq(schema.opsForms.id, form.id))
  if (!form.firstOpenedAt) await background(() => pushCrmState(form.id))
}

export type PublicResult = { ok: true } | { ok: false; reason: 'not_found' | 'locked' }

export async function saveAnswers(token: string, patch: Record<string, unknown>): Promise<PublicResult> {
  const found = await formByToken(token)
  if (!found) return { ok: false, reason: 'not_found' }
  const saved = await getDb().transaction(async (tx) => {
    // Two people on one link, each on their own question: lock the row so neither save is lost.
    const [form] = await tx.select().from(schema.opsForms).where(eq(schema.opsForms.id, found.id)).for('update')
    if (form.handledAt) return { ok: false as const, reason: 'locked' as const }
    const answers = mergeAnswers(visibleQuestions({ ...form, questions: questionsOf(form) }), answersOf(form), patch)
    const now = new Date()
    await tx
      .update(schema.opsForms)
      .set({ answers, updatedAt: now, startedAt: form.startedAt ?? (Object.keys(answers).length ? now : null), ...(form.submittedAt ? { lastCustomerEditAt: now } : {}) })
      .where(eq(schema.opsForms.id, form.id))
    return { ok: true as const, started: !form.startedAt && Object.keys(answers).length > 0 }
  })
  if (!saved.ok) return saved
  if (saved.started) await background(() => pushCrmState(found.id))
  return { ok: true }
}

export async function submitOpsForm(token: string): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'locked' } | { ok: false; reason: 'missing'; missing: string[] }> {
  const form = await formByToken(token)
  if (!form) return { ok: false, reason: 'not_found' }
  if (form.handledAt) return { ok: false, reason: 'locked' }
  const missing = missingAnswers(visibleQuestions({ ...form, questions: questionsOf(form) }), answersOf(form))
  if (missing.length) return { ok: false, reason: 'missing', missing }
  const now = new Date()
  const first = !form.submittedAt
  if (!first && !unsent(form)) return { ok: true }
  // Claim the announcement in the same statement, so a double press sends one email.
  const claimed = await getDb()
    .update(schema.opsForms)
    .set(first ? { submittedAt: now, startedAt: form.startedAt ?? now, updatedAt: now } : { editNotifiedAt: now, updatedAt: now })
    .where(and(eq(schema.opsForms.id, form.id), first ? isNull(schema.opsForms.submittedAt) : sql`${schema.opsForms.editNotifiedAt} is not distinct from ${form.editNotifiedAt}`))
    .returning({ id: schema.opsForms.id })
  if (claimed.length && first) await background(() => pushCrmState(form.id))
  // The customer is told "sent" as soon as it is recorded; the emails to the team follow.
  if (claimed.length) await background(() => announce({ ...form, submittedAt: form.submittedAt ?? now }, first ? 'submitted' : 'updated').catch((error) => log.error('ops form: mail failed', { formId: form.id, error: String(error) })))
  return { ok: true }
}

/** The bell entry and the email to operations: the form is in, or was corrected. */
async function announce(form: Form, kind: 'submitted' | 'updated'): Promise<void> {
  const db = getDb()
  if (kind === 'updated') await db.update(schema.opsForms).set({ editNotifiedAt: new Date() }).where(eq(schema.opsForms.id, form.id))
  const { customerName, orderNumber } = shown(form)
  const who = customerName ?? form.contactName ?? 'לקוח'
  const order = orderNumber ? ` (הזמנה ${orderNumber})` : ''
  const title = kind === 'submitted' ? `${who} מילא את טופס התפעול${order}` : `${who} עדכן את טופס התפעול${order}`
  const link = `/operations?form=${form.id}`
  await db.insert(schema.notifications).values({ organizationId: form.organizationId, type: 'ops_form', agreementId: null, link, title, body: null })

  const questions = visibleQuestions({ ...form, questions: questionsOf(form) })
  const answers = answersOf(form)
  const [files, config, [sender], [lead]] = await Promise.all([
    db.select({ fileName: schema.opsFormFiles.fileName }).from(schema.opsFormFiles).where(and(eq(schema.opsFormFiles.formId, form.id), isNull(schema.opsFormFiles.removedAt))),
    getOpsConfig(form.organizationId),
    db.select({ email: schema.users.email, disabledAt: schema.users.disabledAt }).from(schema.users).where(eq(schema.users.id, form.createdBy)).limit(1),
    db.select({ data: schema.projectLeads.data }).from(schema.projectLeads).where(eq(schema.projectLeads.id, form.leadId)).limit(1),
  ])
  // The salesperson who owns the quote hears it too; read now if the form was sent before we knew.
  const manager = managerOf(lead?.data) ?? (form.externalRef ? await rememberAccountManager(form.id) : null)
  const recipients = [...new Set([...config.recipients, ...(sender && !sender.disabledAt && !sender.email.endsWith('.invalid') ? [sender.email.toLowerCase()] : []), ...(manager?.email ? [manager.email] : [])])]
  if (recipients.length === 0) return
  const facts = [
    ...(customerName ? [{ label: 'לקוח', value: customerName }] : []),
    ...(orderNumber ? [{ label: 'מספר הזמנה', value: orderNumber }] : []),
    ...questions.filter((q) => q.type !== 'files' && !['customerName', 'orderNumber'].includes(q.id)).map((q) => ({ label: q.label, value: formatAnswer(q, answers[q.id]) || 'לא מולא' })),
    { label: 'קבצים', value: files.length ? files.map((f) => f.fileName).join(', ') : 'לא צורפו' },
  ]
  // React Email escapes every value: the answers are a stranger's text.
  const mail = await renderEmail(title, NoticeEmail({ brand: await brandFor({ organizationId: form.organizationId }), title, body: 'הקבצים עצמם מחכים בכרטיס הטופס במערכת.', facts, ctaLabel: 'לפתיחת הטופס', ctaUrl: `${publicBaseUrl()}${link}` }))
  const provider = new InforuEmailProvider()
  for (const to of recipients) {
    const sent = await provider.send({ to, subject: mail.subject, text: mail.text, html: mail.html })
    if (!sent.ok) log.warn('ops form: notification email not sent', { formId: form.id })
  }
}

// ── files ────────────────────────────────────────────────────────────────

const keyPrefix = (form: Pick<Form, 'organizationId' | 'id'>) => `org/${form.organizationId}/ops-forms/${form.id}/`
type FileResult<T> = ({ ok: true } & T) | { ok: false; reason: 'not_found' | 'locked' } | { ok: false; reason: 'invalid'; message: string }

async function liveFiles(formId: string): Promise<number> {
  const [row] = await getDb().select({ n: sql<number>`count(*)::int` }).from(schema.opsFormFiles).where(and(eq(schema.opsFormFiles.formId, formId), isNull(schema.opsFormFiles.removedAt)))
  return row?.n ?? 0
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf', zip: 'application/zip', csv: 'text/csv', txt: 'text/plain', mp4: 'video/mp4', mov: 'video/quicktime',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint',
}

function checkFile(input: { fileName?: unknown; sizeBytes?: unknown; contentType?: unknown }): { fileName: string; sizeBytes: number; contentType: string } | string {
  const fileName = typeof input.fileName === 'string' ? input.fileName.replace(/[\\/\u0000-\u001f]/g, ' ').trim().slice(-150) : ''
  const sizeBytes = typeof input.sizeBytes === 'number' ? Math.floor(input.sizeBytes) : 0
  if (!fileName || !fileAllowed(fileName)) return 'סוג הקובץ הזה לא נתמך. אפשר לצרף תמונות, PDF, קובצי עיצוב, אקסל, וורד ו-ZIP.'
  if (sizeBytes <= 0) return 'הקובץ ריק.'
  if (sizeBytes > MAX_FILE_BYTES) return 'הקובץ גדול מ-25MB. נסו לכווץ אותו או לשלוח קישור בהערות.'
  // Decided by the extension we allowed, never by what the stranger's browser declared: a "logo.png" must not be stored as a web page.
  return { fileName, sizeBytes, contentType: MIME_BY_EXT[fileExt(fileName)] ?? 'application/octet-stream' }
}

/** The storage prefix a link may upload under — for the development stand-in, which has no presigned URL to enforce it. */
export async function opsUploadPrefix(token: string): Promise<string | null> {
  const form = await formByToken(token)
  return form && !form.handledAt ? keyPrefix(form) : null
}

/** Step one of an upload: a short-lived address the browser sends the file to directly. */
export async function presignOpsFile(token: string, input: { fileName?: unknown; sizeBytes?: unknown; contentType?: unknown }): Promise<FileResult<{ key: string; url: string; contentType: string }>> {
  const form = await formByToken(token)
  if (!form) return { ok: false, reason: 'not_found' }
  if (form.handledAt) return { ok: false, reason: 'locked' }
  const file = checkFile(input)
  if (typeof file === 'string') return { ok: false, reason: 'invalid', message: file }
  if ((await liveFiles(form.id)) >= MAX_FILES) return { ok: false, reason: 'invalid', message: `אפשר לצרף עד ${MAX_FILES} קבצים.` }
  const key = `${keyPrefix(form)}${crypto.randomUUID()}.${fileExt(file.fileName)}`
  const url = await presignUpload({ key, maxBytes: MAX_FILE_BYTES, contentTypes: [file.contentType] })
  return { ok: true, key, url, contentType: file.contentType }
}

/** Step two: the file is in storage — put it on the form. */
export async function adoptOpsFile(token: string, input: { key?: unknown; fileName?: unknown; sizeBytes?: unknown; contentType?: unknown }): Promise<FileResult<{ file: { id: string; fileName: string; sizeBytes: number } }>> {
  const form = await formByToken(token)
  if (!form) return { ok: false, reason: 'not_found' }
  if (form.handledAt) return { ok: false, reason: 'locked' }
  const file = checkFile(input)
  if (typeof file === 'string') return { ok: false, reason: 'invalid', message: file }
  const key = typeof input.key === 'string' ? input.key : ''
  // The key must be one this form was handed, and the upload must really be there.
  if (!key.startsWith(keyPrefix(form)) || key.includes('..') || !(await getStorage().exists(key))) return { ok: false, reason: 'invalid', message: 'ההעלאה לא הושלמה. נסו שוב.' }
  if ((await liveFiles(form.id)) >= MAX_FILES) return { ok: false, reason: 'invalid', message: `אפשר לצרף עד ${MAX_FILES} קבצים.` }
  const db = getDb()
  const [row] = await db.insert(schema.opsFormFiles).values({ formId: form.id, storageKey: key, ...file }).onConflictDoNothing().returning({ id: schema.opsFormFiles.id, fileName: schema.opsFormFiles.fileName, sizeBytes: schema.opsFormFiles.sizeBytes })
  if (!row) return { ok: false, reason: 'invalid', message: 'הקובץ כבר צורף.' }
  const now = new Date()
  await db.update(schema.opsForms).set({ startedAt: form.startedAt ?? now, updatedAt: now, ...(form.submittedAt ? { lastCustomerEditAt: now } : {}) }).where(eq(schema.opsForms.id, form.id))
  return { ok: true, file: row }
}

export async function removeOpsFile(token: string, fileId: string): Promise<PublicResult> {
  const form = await formByToken(token)
  if (!form || !UUID.test(fileId)) return { ok: false, reason: 'not_found' }
  if (form.handledAt) return { ok: false, reason: 'locked' }
  const db = getDb()
  const [row] = await db.update(schema.opsFormFiles).set({ removedAt: new Date() }).where(and(eq(schema.opsFormFiles.id, fileId), eq(schema.opsFormFiles.formId, form.id), isNull(schema.opsFormFiles.removedAt))).returning({ key: schema.opsFormFiles.storageKey })
  if (!row) return { ok: false, reason: 'not_found' }
  await getStorage().delete(row.key).catch(() => undefined)
  if (form.submittedAt) await db.update(schema.opsForms).set({ lastCustomerEditAt: new Date() }).where(eq(schema.opsForms.id, form.id))
  return { ok: true }
}

/** Staff only. The public link never gets a file back — only its name. */
/** A response body the platform carries in one piece; anything larger is handed to storage directly. */
export const PROXY_MAX_BYTES = 4 * 1024 * 1024

export async function opsFileForDownload(session: StaffSession, formId: string, fileId: string): Promise<{ storageKey: string; fileName: string; sizeBytes: number } | null> {
  const form = await ownedForm(session, formId)
  if (!form || !UUID.test(fileId)) return null
  const [file] = await getDb().select().from(schema.opsFormFiles).where(and(eq(schema.opsFormFiles.id, fileId), eq(schema.opsFormFiles.formId, form.id), isNull(schema.opsFormFiles.removedAt))).limit(1)
  return file ? { storageKey: file.storageKey, fileName: file.fileName, sizeBytes: file.sizeBytes } : null
}
