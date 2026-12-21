import { and, asc, desc, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { BANKS, allFields, byRole, emptyValues, type ContractDefinition, type ContractValues, type FieldRole, type ItemRow } from '@/lib/contracts/definition'
import { ITEMS_KEY, cleanSubmission, stepErrors } from '@/lib/contracts/validate'
import { normalizeIsraeliPhone, toIsraeliNationalFormat } from '@/lib/phone'
import type { StaffSession } from '@/server/auth/session'
import { generateToken } from '@/server/auth/tokens'
import { FireberryProvider } from '@/server/crm/fireberry'
import { crmOrganization } from '@/server/crm/organization'
import { getDb, schema } from '@/server/db'
import { background } from '@/server/http/background'
import { publicBaseUrl } from '@/server/http/public-url'
import { log } from '@/server/log'
import { completeSigning, contractLink, ensureForms, listContracts, type ContractListItem, type SignMeta, type SignResult } from './contracts'
import { saveContractToCrm, type CrmClient } from './crm'
import { inviteTexts, notifySigned, sendInviteMessages, type ContractMessage, type Providers } from './notify'

/**
 * The private link: a staff member opens a supplier's CRM card, sets the items
 * and the terms, sees the page the supplier will get, and sends the link. The
 * supplier reads the whole agreement first, may correct only the definition's
 * editable steps (business, contact and bank details), and signs. The signed agreement is
 * saved to the CRM on its own and updates that same card.
 */

const SUPPLIER = 1000
type InviteRow = typeof schema.contractInvites.$inferSelect
type CardReader = Pick<FireberryProvider, 'isConfigured' | 'getRecord'>

export const inviteLink = (token: string) => `${publicBaseUrl()}/c/i/${token}`
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Which steps the signer may change, by index. */
export function editableStepIndexes(def: ContractDefinition): number[] {
  const ids = def.invite?.editableSteps ?? []
  return def.steps.map((s, i) => (ids.includes(s.id) ? i : -1)).filter((i) => i >= 0)
}
const lockedStepIndexes = (def: ContractDefinition) => def.steps.map((_, i) => i).filter((i) => !editableStepIndexes(def).includes(i))
const fieldsOfSteps = (def: ContractDefinition, steps: number[]) => steps.flatMap((i) => def.steps[i].sections.flatMap((s) => (s.kind === 'fields' ? s.fields : [])))

/** The card's fields as the agreement's values: the reverse of what the CRM save writes. */
function valuesFromCard(def: ContractDefinition, card: Record<string, unknown>): ContractValues {
  const mobile = str(card.pcfsystemfield104) || str(card.pcfsystemfield130)
  const byRoleValue: Partial<Record<FieldRole, string>> = {
    businessName: str(card.pcfsystemfield109) || str(card.name),
    taxId: str(card.pcfvatid).replace(/\D/g, ''),
    address: str(card.pcfstreet),
    city: str(card.pcfcity),
    contactName: [str(card.pcfsystemfield100), str(card.pcfsystemfield101)].filter(Boolean).join(' '),
    mobile: mobile ? (toIsraeliNationalFormat(mobile) ?? mobile) : '',
    email: str(card.pcfsystemfield103) || str(card.pcfsystemfield125),
    paymentTerms: str(card.pcfsystemfield113),
    branchNumber: str(card.pcfsystemfield120).replace(/\D/g, ''),
    accountName: str(card.pcfsystemfield121),
    accountNumber: str(card.pcfsystemfield122).replace(/\D/g, ''),
  }
  const bank = str(card.pcfsystemfield119)
  const values = emptyValues(def)
  for (const f of allFields(def)) {
    if (f.type === 'bank') {
      const hit = BANKS.find((b) => b.name === bank || b.n === bank.replace(/\D/g, ''))
      if (hit) values[f.key] = hit.n
    } else if (f.role && byRoleValue[f.role]) {
      // A choice keeps its default unless the card holds one of its options.
      if (f.type === 'choice' && !f.allowOther && !f.options?.includes(byRoleValue[f.role]!)) continue
      values[f.key] = byRoleValue[f.role]!
    }
  }
  return values
}

async function supplierForm(organizationId: string) {
  await ensureForms(organizationId)
  const forms = await getDb()
    .select()
    .from(schema.contractForms)
    .where(and(eq(schema.contractForms.organizationId, organizationId), isNull(schema.contractForms.archivedAt), isNotNull(schema.contractForms.publishedAt)))
    .orderBy(asc(schema.contractForms.createdAt))
  return forms.find((f) => (f.definition as ContractDefinition).invite) ?? null
}

async function readCard(session: StaffSession, ref: string, crm: CardReader): Promise<{ ok: true; card: Record<string, unknown> } | { ok: false; message: string }> {
  if (crm.isConfigured()) {
    // The CRM key is global: only the CRM's own organisation reads cards with it.
    if ((await crmOrganization()) !== session.organizationId) return { ok: false, message: 'הארגון הזה אינו מחובר ל-Fireberry.' }
    const card = await crm.getRecord(SUPPLIER, ref).catch((error) => {
      log.error('contract invite: crm read failed', { ref, error: String(error) })
      return null
    })
    return card ? { ok: true, card } : { ok: false, message: 'לא הצלחנו לקרוא את כרטיס הספק מ-Fireberry. נסו שוב בעוד רגע.' }
  }
  if (process.env.NODE_ENV === 'production') return { ok: false, message: 'החיבור ל-Fireberry אינו מוגדר. פנו למנהל המערכת.' }
  // No CRM on a laptop: the supplier as the nightly import left it.
  const c = schema.companies
  const [row] = await getDb()
    .select()
    .from(c)
    .where(and(eq(c.organizationId, session.organizationId), eq(c.crmObjectType, SUPPLIER), sql`lower(${c.crmRecordId}) = lower(${ref})`))
    .limit(1)
  if (!row) return { ok: false, message: 'הספק לא נמצא.' }
  const [first, ...rest] = (row.contactName ?? '').split(/\s+/)
  return { ok: true, card: { name: row.name, pcfvatid: row.taxId, pcfsystemfield100: first, pcfsystemfield101: rest.join(' '), pcfsystemfield104: row.contactPhone, pcfsystemfield103: row.contactEmail } }
}

export type InviteSummary = {
  id: string
  state: 'open' | 'signed' | 'cancelled'
  link: string
  sentAt: string
  sentBy: string | null
  reminderCount: number
  lastRemindedAt: string | null
  messages: ContractMessage[]
  /** crm: saved, failed, or still on its way (the save starts right after signing). */
  contract: { id: string; link: string; signedAt: string; crm: 'saved' | 'failed' | 'pending' } | null
}

export type SupplierPanel =
  | { ok: false; message: string }
  | {
      ok: true
      definition: ContractDefinition
      /** The steps the staff member fills (the items and the terms), by index. */
      prepareSteps: number[]
      values: ContractValues
      /** The items of the last link, when it was not signed: a correction starts from what was sent, not from nothing. */
      items: ItemRow[]
      contact: { businessName: string; contactName: string; mobile: string; email: string }
      invites: InviteSummary[]
    }

/** Only what the staff member sets (the terms), out of anything sent or stored. */
function staffValues(def: ContractDefinition, from: Record<string, unknown>): ContractValues {
  return Object.fromEntries(fieldsOfSteps(def, lockedStepIndexes(def)).flatMap((f) => (typeof from[f.key] === 'string' ? [[f.key, from[f.key] as string]] : [])))
}

/** The supplier's last link, unless it was signed. */
async function lastUnsigned(organizationId: string, ref: string): Promise<InviteRow | null> {
  const i = schema.contractInvites
  const [row] = await getDb()
    .select()
    .from(i)
    .where(and(eq(i.organizationId, organizationId), sql`lower(${i.crmSupplierId}) = lower(${ref})`))
    .orderBy(desc(i.createdAt))
    .limit(1)
  return row && !row.contractId ? row : null
}

/** Everything the CRM card's panel shows: the form to prepare, and what was already sent to this supplier. */
export async function supplierPanel(session: StaffSession, ref: string, crm: CardReader = new FireberryProvider()): Promise<SupplierPanel> {
  const form = await supplierForm(session.organizationId)
  if (!form) return { ok: false, message: 'עוד לא הוגדר הסכם לשליחה מכרטיס ספק.' }
  const def = form.definition as ContractDefinition
  const read = await readCard(session, ref, crm)
  if (!read.ok) return read
  const last = await lastUnsigned(session.organizationId, ref)
  const values = { ...valuesFromCard(def, read.card), ...(last && staffValues(def, last.values as ContractValues)) }
  return {
    ok: true,
    definition: def,
    prepareSteps: lockedStepIndexes(def),
    values,
    items: last ? cleanSubmission(def, {}, last.items).items : [],
    contact: { businessName: byRole(def, values, 'businessName'), contactName: byRole(def, values, 'contactName'), mobile: byRole(def, values, 'mobile'), email: byRole(def, values, 'email') },
    invites: await listInvites(session.organizationId, ref),
  }
}

type InviteJoin = { i: InviteRow; sender: string | null; c: { id: string; token: string; signedAt: Date; crmSavedAt: Date | null; crmError: string | null } | null }

const summaryOf = ({ i: r, sender, c }: InviteJoin): InviteSummary => ({
  id: r.id,
  state: r.contractId ? 'signed' : r.cancelledAt ? 'cancelled' : 'open',
  link: inviteLink(r.token),
  sentAt: r.createdAt.toISOString(),
  sentBy: sender,
  reminderCount: r.reminderCount,
  lastRemindedAt: r.lastRemindedAt?.toISOString() ?? null,
  messages: (r.messages as ContractMessage[]) ?? [],
  contract: c?.id ? { id: c.id, link: contractLink(c.token), signedAt: c.signedAt.toISOString(), crm: c.crmSavedAt ? 'saved' : c.crmError || Date.now() - c.signedAt.getTime() > 2 * 60_000 ? 'failed' : 'pending' } : null,
})

const invitesWith = (where: ReturnType<typeof and>, limit: number): Promise<InviteJoin[]> =>
  getDb()
    .select({ i: schema.contractInvites, sender: schema.users.name, c: { id: schema.contracts.id, token: schema.contracts.accessToken, signedAt: schema.contracts.signedAt, crmSavedAt: schema.contracts.crmSavedAt, crmError: schema.contracts.crmError } })
    .from(schema.contractInvites)
    .leftJoin(schema.users, eq(schema.users.id, schema.contractInvites.sentBy))
    .leftJoin(schema.contracts, eq(schema.contracts.id, schema.contractInvites.contractId))
    .where(where)
    .orderBy(desc(schema.contractInvites.createdAt))
    .limit(limit)

async function listInvites(organizationId: string, ref: string): Promise<InviteSummary[]> {
  const i = schema.contractInvites
  return (await invitesWith(and(eq(i.organizationId, organizationId), sql`lower(${i.crmSupplierId}) = lower(${ref})`), 20)).map(summaryOf)
}

// ── the list of everything ───────────────────────────────────────────────

export type TrackState = InviteSummary['state']
export type TrackContract = Omit<ContractListItem, 'signedAt' | 'crmSavedAt'> & { signedAt: string; crmSavedAt: string | null }
export type TrackRow = {
  key: string
  state: TrackState
  businessName: string | null
  taxId: string | null
  /** The agent who collected the signature, or the staff member who sent the link. */
  by: string | null
  /** When it was signed; for a link not signed, when it was sent. */
  at: string
  crmSupplierId: string | null
  contract: TrackContract | null
  invite: InviteSummary | null
}
export type Tracking = { rows: TrackRow[]; counts: Record<'all' | 'open' | 'signed', number> }

/** Every agreement in one list: the signed ones (by either link), and the private links still waiting or cancelled. */
export async function listTracking(session: StaffSession, search = '', state: 'all' | 'open' | 'signed' = 'all'): Promise<Tracking> {
  const q = search.trim().slice(0, 80)
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
  const i = schema.contractInvites
  const [signed, waiting] = await Promise.all([
    listContracts(session, q),
    invitesWith(and(eq(i.organizationId, session.organizationId), isNull(i.contractId), q ? or(ilike(i.businessName, like), sql`${i.values}::text ilike ${like}`) : undefined), 500),
  ])
  const rows: TrackRow[] = [
    ...signed.map((c): TrackRow => ({ key: c.id, state: 'signed', businessName: c.businessName, taxId: c.taxId, by: c.agentName, at: c.signedAt.toISOString(), crmSupplierId: c.crmSupplierId, contract: { ...c, signedAt: c.signedAt.toISOString(), crmSavedAt: c.crmSavedAt?.toISOString() ?? null }, invite: null })),
    ...waiting.map((w): TrackRow => {
      const def = w.i.definition as ContractDefinition
      const invite = summaryOf(w)
      return { key: w.i.id, state: invite.state, businessName: w.i.businessName, taxId: byRole(def, w.i.values as ContractValues, 'taxId') || null, by: w.sender, at: invite.sentAt, crmSupplierId: w.i.crmSupplierId, contract: null, invite }
    }),
  ].sort((a, b) => (a.at < b.at ? 1 : -1))
  const counts = { all: rows.length, open: rows.filter((r) => r.state === 'open').length, signed: signed.length }
  return { rows: state === 'all' ? rows : rows.filter((r) => r.state === state), counts }
}

export type InviteResult = { ok: true; id: string; link: string; delivered: boolean } | { ok: false; message: string; errors?: Record<string, string> }

type Prepared = { ok: true; form: typeof schema.contractForms.$inferSelect; def: ContractDefinition; values: ContractValues; items: ItemRow[]; mobile: string; email: string }

/** The agreement as it would go out now: the card's details with the staff member's items and terms, checked. */
async function prepareInvite(session: StaffSession, ref: string, body: Record<string, unknown>, crm: CardReader): Promise<Prepared | Extract<InviteResult, { ok: false }>> {
  const form = await supplierForm(session.organizationId)
  if (!form) return { ok: false, message: 'עוד לא הוגדר הסכם לשליחה מכרטיס ספק.' }
  // Whoever sent it is on record; nobody is asked "who is signing you up" on a private link.
  const def: ContractDefinition = { ...(form.definition as ContractDefinition), askAgent: false }
  const read = await readCard(session, ref, crm)
  if (!read.ok) return read

  const fromStaff = body.values && typeof body.values === 'object' ? (body.values as Record<string, unknown>) : {}
  const { values, items } = cleanSubmission(def, { ...valuesFromCard(def, read.card), ...staffValues(def, fromStaff) }, body.items)
  const errors = Object.assign({}, ...lockedStepIndexes(def).map((s) => stepErrors(def, s, values, items, null))) as Record<string, string>
  if (Object.keys(errors).length) return { ok: false, message: errors[ITEMS_KEY] ?? 'נשארו פרטים לתקן.', errors }

  const mobile = byRole(def, values, 'mobile')
  const email = byRole(def, values, 'email').toLowerCase()
  if (!mobile && !email) return { ok: false, message: 'לכרטיס הספק אין נייד ואין מייל של איש קשר. השלימו אותם ב-Fireberry כדי לשלוח.' }
  return { ok: true, form, def, values, items, mobile, email }
}

export type InvitePreview = {
  definition: ContractDefinition
  values: ContractValues
  items: ItemRow[]
  editableSteps: number[]
  sentBy: string | null
  to: { name: string; mobile: string; email: string }
  sms: string
}

/** What the supplier would get, before anything is stored or sent. */
export async function previewInvite(session: StaffSession, ref: string, body: Record<string, unknown>, crm: CardReader = new FireberryProvider()): Promise<{ ok: true; preview: InvitePreview } | Extract<InviteResult, { ok: false }>> {
  const p = await prepareInvite(session, ref, body, crm)
  if (!p.ok) return p
  return {
    ok: true,
    preview: {
      definition: p.def,
      values: p.values,
      items: p.items,
      editableSteps: editableStepIndexes(p.def),
      sentBy: session.name,
      to: { name: byRole(p.def, p.values, 'contactName'), mobile: p.mobile, email: p.email },
      sms: inviteTexts(p.def, p.values, 'invite', inviteLink('…')).sms,
    },
  }
}

/** "Approve and send" on the preview: stores the link and sends it by SMS and email. */
export async function createInvite(session: StaffSession, ref: string, body: Record<string, unknown>, deps: { crm?: CardReader; providers?: Providers } = {}): Promise<InviteResult> {
  const p = await prepareInvite(session, ref, body, deps.crm ?? new FireberryProvider())
  if (!p.ok) return p
  const { form, def, values, items, mobile, email } = p

  const db = getDb()
  // One open link per supplier: a new one replaces the old.
  await db
    .update(schema.contractInvites)
    .set({ cancelledAt: new Date() })
    .where(and(eq(schema.contractInvites.organizationId, session.organizationId), sql`lower(${schema.contractInvites.crmSupplierId}) = lower(${ref})`, isNull(schema.contractInvites.contractId), isNull(schema.contractInvites.cancelledAt)))
  const token = generateToken(24)
  const [row] = await db
    .insert(schema.contractInvites)
    .values({
      organizationId: session.organizationId,
      formId: form.id,
      formVersion: form.version,
      definition: def,
      values,
      items,
      token,
      crmSupplierId: ref,
      businessName: byRole(def, values, 'businessName') || null,
      email: email || null,
      mobile: (mobile && normalizeIsraeliPhone(mobile)) || mobile || null,
      sentBy: session.userId,
    })
    .returning({ id: schema.contractInvites.id })
  const sent = await sendInviteMessages(row.id, 'invite', deps.providers)
  log.info('contract invite sent', { inviteId: row.id, organizationId: session.organizationId, delivered: sent.some((m) => m.ok) })
  return { ok: true, id: row.id, link: inviteLink(token), delivered: sent.some((m) => m.ok) }
}

async function openInviteForStaff(session: StaffSession, id: string): Promise<InviteRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const [row] = await getDb()
    .select()
    .from(schema.contractInvites)
    .where(and(eq(schema.contractInvites.id, id), eq(schema.contractInvites.organizationId, session.organizationId)))
    .limit(1)
  return row && !row.contractId && !row.cancelledAt ? row : null
}

/** The card's "remind" button. */
export async function remindInvite(session: StaffSession, id: string, providers?: Providers): Promise<{ ok: true } | { ok: false; message: string }> {
  const row = await openInviteForStaff(session, id)
  if (!row) return { ok: false, message: 'הקישור כבר לא פתוח.' }
  const sent = await sendInviteMessages(row.id, 'reminder', providers)
  if (!sent.some((m) => m.ok)) return { ok: false, message: 'התזכורת לא נשלחה. נסו שוב בעוד רגע.' }
  await getDb()
    .update(schema.contractInvites)
    .set({ reminderCount: sql`${schema.contractInvites.reminderCount} + 1`, lastRemindedAt: new Date() })
    .where(eq(schema.contractInvites.id, row.id))
  return { ok: true }
}

/** Nothing is chased before this, and nothing is chased forever. Counted in calendar days in Israel. */
export const REMIND_EVERY_DAYS = 3
export const MAX_REMINDERS = 3
const IL_WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short' })

/**
 * The morning job: a link nobody signed is reminded 3 days after it was sent,
 * and every 3 days after that, 3 times at most — Sunday to Thursday only. A
 * reminder someone sent by hand counts, and restarts the 3 days.
 */
export async function runInviteReminders(now = new Date(), providers?: Providers): Promise<number> {
  if (['Fri', 'Sat'].includes(IL_WEEKDAY.format(now))) return 0
  const i = schema.contractInvites
  const db = getDb()
  const day = (value: unknown) => sql`(${value} at time zone 'Asia/Jerusalem')::date`
  const due = await db
    .select({ id: i.id, count: i.reminderCount })
    .from(i)
    .where(and(isNull(i.contractId), isNull(i.cancelledAt), sql`${i.reminderCount} < ${MAX_REMINDERS}`, sql`${day(sql`${now.toISOString()}::timestamptz`)} - ${day(sql`coalesce(${i.lastRemindedAt}, ${i.createdAt})`)} >= ${REMIND_EVERY_DAYS}`))
    .limit(200)
  let sent = 0
  for (const row of due) {
    // Claimed before sending: two runs on the same morning send one reminder.
    const claimed = await db
      .update(i)
      .set({ reminderCount: row.count + 1, lastRemindedAt: now })
      .where(and(eq(i.id, row.id), eq(i.reminderCount, row.count), isNull(i.contractId), isNull(i.cancelledAt)))
      .returning({ id: i.id })
    if (!claimed.length) continue
    const messages = await sendInviteMessages(row.id, 'reminder', providers).catch((error) => {
      log.error('contract invite reminder failed', { inviteId: row.id, error: String(error) })
      return []
    })
    if (messages.some((m) => m.ok)) sent++
  }
  if (due.length) log.info('contract invite reminders', { due: due.length, sent })
  return sent
}

export async function cancelInvite(session: StaffSession, id: string): Promise<boolean> {
  const row = await openInviteForStaff(session, id)
  if (!row) return false
  await getDb().update(schema.contractInvites).set({ cancelledAt: new Date() }).where(eq(schema.contractInvites.id, row.id))
  return true
}

// ── the supplier's side ──────────────────────────────────────────────────

async function inviteByToken(token: string): Promise<InviteRow | null> {
  if (!/^[\w-]{20,64}$/.test(token)) return null
  const [row] = await getDb().select().from(schema.contractInvites).where(eq(schema.contractInvites.token, token)).limit(1)
  return row ?? null
}

export type PublicInvite =
  | { state: 'open'; definition: ContractDefinition; values: ContractValues; items: ItemRow[]; editableSteps: number[]; sentBy: string | null }
  | { state: 'signed'; signedLink: string }
  | { state: 'cancelled' }

export async function publicInvite(token: string): Promise<PublicInvite | null> {
  const row = await inviteByToken(token)
  if (!row) return null
  if (row.contractId) {
    const [c] = await getDb().select({ token: schema.contracts.accessToken }).from(schema.contracts).where(eq(schema.contracts.id, row.contractId)).limit(1)
    return c ? { state: 'signed', signedLink: contractLink(c.token) } : { state: 'cancelled' }
  }
  if (row.cancelledAt) return { state: 'cancelled' }
  const def = row.definition as ContractDefinition
  const [sender] = row.sentBy ? await getDb().select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, row.sentBy)).limit(1) : []
  return { state: 'open', definition: def, values: row.values as ContractValues, items: row.items as ItemRow[], editableSteps: editableStepIndexes(def), sentBy: sender?.name ?? null }
}

export type InviteSignResult = { ok: true; token: string } | Extract<SignResult, { ok: false }> | { ok: false; reason: 'closed' }

/** Signing through the private link: only the editable steps and the signer's name are taken from the browser. */
export async function signInvite(token: string, body: Record<string, unknown>, meta: SignMeta, crm?: CrmClient): Promise<InviteSignResult> {
  const row = await inviteByToken(token)
  if (!row) return { ok: false, reason: 'not_found' }
  if (row.contractId || row.cancelledAt) return { ok: false, reason: 'closed' }
  const def = row.definition as ContractDefinition
  const theirs = body.values && typeof body.values === 'object' ? (body.values as Record<string, unknown>) : {}
  const open = [...fieldsOfSteps(def, editableStepIndexes(def)), def.sign.signer]
  const edited = Object.fromEntries(open.map((f) => [f.key, theirs[f.key]]).filter(([, v]) => typeof v === 'string'))
  const { values, items } = cleanSubmission(def, { ...(row.values as ContractValues), ...edited }, row.items)

  // The link is claimed right after the signing is stored, so a double press leaves one agreement.
  const db = getDb()
  const done = await completeSigning({ organizationId: row.organizationId, formId: row.formId, formVersion: row.formVersion, def, values, items, agent: null, body, meta, invite: { id: row.id, crmSupplierId: row.crmSupplierId, sentBy: row.sentBy } })
  if (!done.ok) return done
  const claimed = await db
    .update(schema.contractInvites)
    .set({ contractId: done.id })
    .where(and(eq(schema.contractInvites.id, row.id), isNull(schema.contractInvites.contractId), isNull(schema.contractInvites.cancelledAt)))
    .returning({ id: schema.contractInvites.id })
  if (!claimed.length) {
    // The other press won: this copy is not the agreement.
    await db.delete(schema.contracts).where(eq(schema.contracts.id, done.id))
    return { ok: false, reason: 'closed' }
  }
  await background(async () => {
    await notifySigned(done.id)
    await saveContractToCrm(done.id, crm)
  })
  return { ok: true, token: done.token }
}
