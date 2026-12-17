import { createHash } from 'node:crypto'
import { and, asc, desc, eq, ilike, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { byRole, type ContractDefinition, type ContractValues, type ItemRow } from '@/lib/contracts/definition'
import { SUPPLIER_AGREEMENT } from '@/lib/contracts/supplier-agreement'
import { cleanSubmission, firstInvalidStep } from '@/lib/contracts/validate'
import { normalizeIsraeliPhone, toIsraeliNationalFormat } from '@/lib/phone'
import { generateToken, hashToken, safeEqualHex } from '@/server/auth/tokens'
import type { StaffSession } from '@/server/auth/session'
import { crmOrganization } from '@/server/crm/organization'
import { FireberryProvider } from '@/server/crm/fireberry'
import { getDb, schema } from '@/server/db'
import { background } from '@/server/http/background'
import { publicBaseUrl } from '@/server/http/public-url'
import { log } from '@/server/log'
import { getStorage } from '@/server/storage/blob'
import { saveContractToCrm, type CrmState } from './crm'
import { renderContractPdf } from './document'
import { notifySigned, officeEmail, resendToSigner, sendToOffice, type ContractMessage } from './notify'

/**
 * The agreement engine's server side: the forms an organisation offers, the
 * agents who collect signatures, and signing. Signing is the one write a
 * stranger can make, so everything it stores is re-derived here from the
 * definition, never taken from the browser as is.
 */

type FormRow = typeof schema.contractForms.$inferSelect
type ContractRow = typeof schema.contracts.$inferSelect

export const formLink = (slug: string) => `${publicBaseUrl()}/c/${slug}`
export const contractLink = (token: string) => `${publicBaseUrl()}/c/signed/${token}`
const definitionOf = (row: { definition: unknown }) => row.definition as ContractDefinition

/** The built-in agreements an organisation starts with. */
const SEEDS = [{ key: 'supplier', name: 'הסכם ספקים', definition: SUPPLIER_AGREEMENT }]

/** JSON with its keys in order: the database hands a stored object back with its keys rearranged. */
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v))

/**
 * Seeds the built-in agreements the organisation does not have yet, and
 * brings an existing built-in one up to its current text: until there is an
 * editor, the code is where a built-in agreement is written. A changed text
 * is a new version; agreements already signed keep their own copy. Idempotent.
 */
export async function ensureForms(organizationId: string): Promise<void> {
  const db = getDb()
  const have = await db.select({ id: schema.contractForms.id, seedKey: schema.contractForms.seedKey, definition: schema.contractForms.definition, version: schema.contractForms.version, editedAt: schema.contractForms.editedAt }).from(schema.contractForms).where(eq(schema.contractForms.organizationId, organizationId))
  for (const seed of SEEDS) {
    const row = have.find((h) => h.seedKey === seed.key)
    if (!row) {
      await db.insert(schema.contractForms).values({ organizationId, slug: generateToken(9), name: seed.name, seedKey: seed.key, definition: seed.definition, publishedAt: new Date() })
      // Once the team has published its own edit, the agreement is theirs: the code no longer rewrites it.
    } else if (!row.editedAt && canonical(row.definition) !== canonical(seed.definition)) {
      await db.update(schema.contractForms).set({ definition: seed.definition, version: row.version + 1, updatedAt: new Date() }).where(and(eq(schema.contractForms.id, row.id), eq(schema.contractForms.version, row.version)))
    }
  }
}

export type FormSummary = { id: string; name: string; link: string; version: number; signedCount: number; /** Live: its link opens. */ published: boolean; /** Edits waiting to be published. */ hasDraft: boolean }

export async function listForms(session: StaffSession): Promise<FormSummary[]> {
  await ensureForms(session.organizationId)
  const db = getDb()
  const rows = await db
    .select({
      id: schema.contractForms.id,
      name: schema.contractForms.name,
      slug: schema.contractForms.slug,
      version: schema.contractForms.version,
      publishedAt: schema.contractForms.publishedAt,
      hasDraft: sql<boolean>`${schema.contractForms.draft} is not null`,
      signedCount: sql<number>`(select count(*)::int from ${schema.contracts} where ${schema.contracts.formId} = ${schema.contractForms.id})`,
    })
    .from(schema.contractForms)
    .where(and(eq(schema.contractForms.organizationId, session.organizationId), isNull(schema.contractForms.archivedAt)))
    .orderBy(asc(schema.contractForms.createdAt))
  return rows.map((r) => ({ id: r.id, name: r.name, link: formLink(r.slug), version: r.version, signedCount: r.signedCount, published: r.publishedAt !== null, hasDraft: r.hasDraft }))
}

// ── agents ───────────────────────────────────────────────────────────────

export type Agent = { id: string; name: string; email: string | null; mobile: string | null; crmUserId: string | null }
export type PublicAgent = { id: string; name: string }

export async function listAgents(organizationId: string): Promise<Agent[]> {
  const rows = await getDb()
    .select({ id: schema.contractAgents.id, name: schema.contractAgents.name, email: schema.contractAgents.email, mobile: schema.contractAgents.mobile, crmUserId: schema.contractAgents.crmUserId })
    .from(schema.contractAgents)
    .where(and(eq(schema.contractAgents.organizationId, organizationId), isNull(schema.contractAgents.archivedAt)))
    .orderBy(asc(schema.contractAgents.name))
  // Stored international, shown the way people write it.
  return rows.map((a) => ({ ...a, mobile: toIsraeliNationalFormat(a.mobile) ?? a.mobile }))
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type AgentInput = { name?: unknown; email?: unknown; mobile?: unknown; crmUserId?: unknown }
type Saved = { ok: true; id: string } | { ok: false; message: string }

function cleanAgent(input: AgentInput): { ok: true; value: Omit<Agent, 'id'> } | { ok: false; message: string } {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const name = str(input.name).slice(0, 80)
  if (!name) return { ok: false, message: 'חסר שם' }
  const email = str(input.email).toLowerCase().slice(0, 200) || null
  if (email && !EMAIL.test(email)) return { ok: false, message: 'כתובת המייל אינה תקינה' }
  const rawMobile = str(input.mobile)
  const mobile = rawMobile ? normalizeIsraeliPhone(rawMobile) : null
  if (rawMobile && !mobile) return { ok: false, message: 'מספר הנייד אינו תקין' }
  return { ok: true, value: { name, email, mobile, crmUserId: str(input.crmUserId).slice(0, 80) || null } }
}

export async function saveAgent(session: StaffSession, id: string | null, input: AgentInput): Promise<Saved> {
  if (id && !UUID.test(id)) return { ok: false, message: 'הסוכן לא נמצא' }
  const clean = cleanAgent(input)
  if (!clean.ok) return clean
  const db = getDb()
  if (id) {
    const [row] = await db
      .update(schema.contractAgents)
      .set(clean.value)
      .where(and(eq(schema.contractAgents.id, id), eq(schema.contractAgents.organizationId, session.organizationId), isNull(schema.contractAgents.archivedAt)))
      .returning({ id: schema.contractAgents.id })
    return row ? { ok: true, id: row.id } : { ok: false, message: 'הסוכן לא נמצא' }
  }
  const [row] = await db.insert(schema.contractAgents).values({ ...clean.value, organizationId: session.organizationId }).returning({ id: schema.contractAgents.id })
  return { ok: true, id: row.id }
}

/** Off the public list; agreements they collected keep their name. */
export async function archiveAgent(session: StaffSession, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false
  const rows = await getDb()
    .update(schema.contractAgents)
    .set({ archivedAt: new Date() })
    .where(and(eq(schema.contractAgents.id, id), eq(schema.contractAgents.organizationId, session.organizationId), isNull(schema.contractAgents.archivedAt)))
    .returning({ id: schema.contractAgents.id })
  return rows.length > 0
}

// ── the public form ──────────────────────────────────────────────────────

export type PublicForm = { slug: string; definition: ContractDefinition; agents: PublicAgent[] }

async function formBySlug(slug: string): Promise<FormRow | null> {
  if (!/^[\w-]{6,64}$/.test(slug)) return null
  const [row] = await getDb()
    .select()
    .from(schema.contractForms)
    .where(and(eq(schema.contractForms.slug, slug), isNull(schema.contractForms.archivedAt), isNotNull(schema.contractForms.publishedAt)))
    .limit(1)
  return row ?? null
}

export async function publicForm(slug: string): Promise<PublicForm | null> {
  const form = await formBySlug(slug)
  if (!form) return null
  const definition = definitionOf(form)
  const agents = definition.askAgent ? (await listAgents(form.organizationId)).map((a) => ({ id: a.id, name: a.name })) : []
  return { slug, definition, agents }
}

const SIGNATURE = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/
/** A drawn signature at tablet resolution is ~30–80 KB; anything far larger is not a signature. */
const MAX_SIGNATURE_BYTES = 400_000

export type SignResult =
  | { ok: true; token: string; agentKey: string }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid'; step: number; errors: Record<string, string> }

export async function signContract(slug: string, body: Record<string, unknown>, meta: SignMeta): Promise<SignResult> {
  const form = await formBySlug(slug)
  if (!form) return { ok: false, reason: 'not_found' }
  const def = definitionOf(form)
  const { values, items } = cleanSubmission(def, body.values, body.items)

  let agent: Agent | null = null
  if (def.askAgent) {
    const agentId = typeof body.agentId === 'string' ? body.agentId : ''
    agent = (await listAgents(form.organizationId)).find((a) => a.id === agentId) ?? null
    if (!agent) return { ok: false, reason: 'invalid', step: 0, errors: { _agent: 'בחרו מי מחתים' } }
  }
  const done = await completeSigning({ organizationId: form.organizationId, formId: form.id, formVersion: form.version, def, values, items, agent, body, meta })
  if (!done.ok) return done
  await background(() => notifySigned(done.id))
  return { ok: true, token: done.token, agentKey: done.agentKey }
}

export type SignMeta = { ip: string | null; userAgent: string | null }

type Signing = {
  organizationId: string
  formId: string
  formVersion: number
  def: ContractDefinition
  values: ContractValues
  items: ItemRow[]
  agent: Agent | null
  body: Record<string, unknown>
  meta: SignMeta
  invite?: { id: string; crmSupplierId: string; sentBy: string | null }
}

/** Checks the whole agreement and the signature, prints the PDF and stores the signed record. Shared by the public form and the private link. */
export async function completeSigning(x: Signing): Promise<({ ok: true; id: string; token: string; agentKey: string }) | Extract<SignResult, { ok: false }>> {
  const { def, values, items, body } = x
  const signStep = def.steps.length
  const invalid = firstInvalidStep(def, values, items, x.agent?.id ?? null)
  if (invalid) return { ok: false, reason: 'invalid', ...invalid }
  if (body.agreed !== true) return { ok: false, reason: 'invalid', step: signStep, errors: { _agreed: 'יש לאשר שקראתם את ההסכם' } }
  const match = typeof body.signature === 'string' ? SIGNATURE.exec(body.signature) : null
  const signature = match ? Buffer.from(match[1], 'base64') : null
  if (!signature || signature.length < 200 || signature.length > MAX_SIGNATURE_BYTES) {
    return { ok: false, reason: 'invalid', step: signStep, errors: { _signature: 'חסרה חתימה: חתמו באצבע בתוך המסגרת' } }
  }

  const signedAt = new Date()
  const pdf = await renderContractPdf(def, { values, items, signature: `data:image/png;base64,${signature.toString('base64')}`, signedAt, agentName: x.agent?.name ?? null, version: x.formVersion })

  const id = crypto.randomUUID()
  const prefix = `org/${x.organizationId}/contracts/${id}/`
  const storage = getStorage()
  await storage.put(`${prefix}signature.png`, signature, 'image/png')
  await storage.put(`${prefix}agreement.pdf`, pdf, 'application/pdf')

  const token = generateToken(24)
  // The signer's link only opens the copy; the device that signed also gets this key for the buttons.
  const agentKey = generateToken(24)
  const mobile = byRole(def, values, 'mobile')
  await getDb()
    .insert(schema.contracts)
    .values({
      id,
      organizationId: x.organizationId,
      formId: x.formId,
      formVersion: x.formVersion,
      definition: def,
      values,
      items,
      agentId: x.agent?.id ?? null,
      accessToken: token,
      agentKeyHash: hashToken(agentKey),
      businessName: byRole(def, values, 'businessName') || null,
      taxId: byRole(def, values, 'taxId').replace(/\D/g, '') || null,
      signerName: byRole(def, values, 'signerName') || null,
      email: byRole(def, values, 'email').toLowerCase() || null,
      mobile: (mobile && normalizeIsraeliPhone(mobile)) || mobile || null,
      signatureKey: `${prefix}signature.png`,
      pdfKey: `${prefix}agreement.pdf`,
      pdfSha256: createHash('sha256').update(pdf).digest('hex'),
      signedAt,
      signerIp: x.meta.ip,
      signerUserAgent: x.meta.userAgent?.slice(0, 400) ?? null,
      // A private link already knows its CRM card: the save updates that card instead of searching by ח.פ.
      ...(x.invite ? { inviteId: x.invite.id, sentBy: x.invite.sentBy, crmState: { supplierId: x.invite.crmSupplierId, createdSupplier: false, fromInvite: true } satisfies CrmState } : {}),
    })
  log.info('contract signed', { contractId: id, formId: x.formId, organizationId: x.organizationId, inviteId: x.invite?.id })
  return { ok: true, id, token, agentKey }
}

// ── after signing ────────────────────────────────────────────────────────

export type SignedView = {
  title: string
  businessName: string
  signerName: string
  email: string
  mobile: string
  contactName: string
  agentName: string | null
  signedAt: string
  link: string
  fileName: string
}

async function contractByToken(token: string): Promise<(ContractRow & { agentName: string | null }) | null> {
  if (!/^[\w-]{20,64}$/.test(token)) return null
  const [row] = await getDb()
    .select({ contract: schema.contracts, agentName: schema.contractAgents.name })
    .from(schema.contracts)
    .leftJoin(schema.contractAgents, eq(schema.contractAgents.id, schema.contracts.agentId))
    .where(eq(schema.contracts.accessToken, token))
    .limit(1)
  return row ? { ...row.contract, agentName: row.agentName } : null
}

const fileNameOf = (c: Pick<ContractRow, 'definition' | 'businessName'>) => `${definitionOf(c).title}${c.businessName ? ` - ${c.businessName}` : ''}.pdf`.replace(/[\\/:*?"<>|]/g, '')

export async function signedView(token: string): Promise<SignedView | null> {
  const c = await contractByToken(token)
  if (!c) return null
  const def = definitionOf(c)
  const values = c.values as Record<string, string>
  return {
    title: def.title,
    businessName: c.businessName ?? '',
    signerName: c.signerName ?? '',
    email: c.email ?? '',
    mobile: byRole(def, values, 'mobile'),
    contactName: byRole(def, values, 'contactName'),
    agentName: c.agentName,
    signedAt: c.signedAt.toISOString(),
    link: contractLink(token),
    fileName: fileNameOf(c),
  }
}

export async function signedPdf(token: string): Promise<{ pdf: Buffer; fileName: string } | null> {
  const c = await contractByToken(token)
  if (!c) return null
  return { pdf: await getStorage().get(c.pdfKey), fileName: fileNameOf(c) }
}

// ── staff list ───────────────────────────────────────────────────────────

export type ContractListItem = {
  id: string
  formName: string
  businessName: string | null
  taxId: string | null
  signerName: string | null
  agentName: string | null
  signedAt: Date
  crmSavedAt: Date | null
  crmError: string | null
  title: string
  contactName: string
  mobile: string
  link: string
  /** The CRM supplier card it belongs to, once known: from the private link, or after the save. */
  crmSupplierId: string | null
}

export async function listContracts(session: StaffSession, search = ''): Promise<ContractListItem[]> {
  const q = search.trim().slice(0, 80)
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
  const rows = await getDb()
    .select({
      id: schema.contracts.id,
      formName: schema.contractForms.name,
      businessName: schema.contracts.businessName,
      taxId: schema.contracts.taxId,
      signerName: schema.contracts.signerName,
      agentName: schema.contractAgents.name,
      senderName: schema.users.name,
      signedAt: schema.contracts.signedAt,
      crmSavedAt: schema.contracts.crmSavedAt,
      crmError: schema.contracts.crmError,
      crmSupplierId: schema.contracts.crmSupplierId,
      crmState: schema.contracts.crmState,
      definition: schema.contracts.definition,
      values: schema.contracts.values,
      accessToken: schema.contracts.accessToken,
    })
    .from(schema.contracts)
    .innerJoin(schema.contractForms, eq(schema.contractForms.id, schema.contracts.formId))
    .leftJoin(schema.contractAgents, eq(schema.contractAgents.id, schema.contracts.agentId))
    .leftJoin(schema.users, eq(schema.users.id, schema.contracts.sentBy))
    .where(
      and(
        eq(schema.contracts.organizationId, session.organizationId),
        q ? or(ilike(schema.contracts.businessName, like), ilike(schema.contracts.taxId, like), ilike(schema.contracts.signerName, like)) : undefined,
      ),
    )
    .orderBy(desc(schema.contracts.signedAt))
    .limit(500)
  return rows.map(({ definition, values, accessToken, senderName, crmState, ...r }) => {
    const def = definition as ContractDefinition
    const v = values as Record<string, string>
    // Whoever brought the signature: the agent on the public form, the sender of a private link.
    return { ...r, agentName: r.agentName ?? senderName, crmSupplierId: r.crmSupplierId ?? (crmState as CrmState).supplierId ?? null, title: def.title, contactName: byRole(def, v, 'contactName'), mobile: byRole(def, v, 'mobile'), link: contractLink(accessToken) }
  })
}

/** The signed PDF for staff, scoped to their organisation. */
export async function contractPdfForStaff(session: StaffSession, id: string): Promise<{ pdf: Buffer; fileName: string } | null> {
  if (!UUID.test(id)) return null
  const [c] = await getDb()
    .select()
    .from(schema.contracts)
    .where(and(eq(schema.contracts.id, id), eq(schema.contracts.organizationId, session.organizationId)))
    .limit(1)
  if (!c) return null
  return { pdf: await getStorage().get(c.pdfKey), fileName: fileNameOf(c) }
}


// ── after signing: status and the buttons ────────────────────────────────

export type ContractStatus = {
  messages: ContractMessage[]
  officeEmail: string
  crm: { available: boolean; savedAt: string | null; createdSupplier: boolean | null; error: string | null; quoteId: string | null }
}

export type ContractAction = 'status' | 'resend' | 'office' | 'crm'

/** The done screen is for the meeting the agreement was signed in: its key stops working a day later. */
const DEVICE_KEY_MS = 24 * 60 * 60_000

/** The agreement behind a signer link, but only for the device holding its agent key, and only for a day. */
export async function contractIdForAgent(token: string, key: unknown, now = new Date()): Promise<string | null> {
  if (!/^[\w-]{20,64}$/.test(token) || typeof key !== 'string' || !/^[\w-]{20,64}$/.test(key)) return null
  const [row] = await getDb().select({ id: schema.contracts.id, hash: schema.contracts.agentKeyHash, signedAt: schema.contracts.signedAt }).from(schema.contracts).where(eq(schema.contracts.accessToken, token)).limit(1)
  if (!row?.hash || !safeEqualHex(row.hash, hashToken(key))) return null
  return now.getTime() - row.signedAt.getTime() <= DEVICE_KEY_MS ? row.id : null
}

export async function contractIdForStaff(session: StaffSession, id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  const [row] = await getDb().select({ id: schema.contracts.id }).from(schema.contracts).where(and(eq(schema.contracts.id, id), eq(schema.contracts.organizationId, session.organizationId))).limit(1)
  return row?.id ?? null
}

export async function contractStatus(contractId: string): Promise<ContractStatus | null> {
  const [c] = await getDb().select().from(schema.contracts).where(eq(schema.contracts.id, contractId)).limit(1)
  if (!c) return null
  const def = definitionOf(c)
  const state = c.crmState as CrmState
  const available = def.crm === 'supplier-quote' && new FireberryProvider().isConfigured() && (await crmOrganization()) === c.organizationId
  return {
    messages: (c.messages as ContractMessage[]) ?? [],
    officeEmail: await officeEmail(c.organizationId),
    crm: { available, savedAt: c.crmSavedAt?.toISOString() ?? null, createdSupplier: c.crmSavedAt ? Boolean(state.createdSupplier) : null, error: c.crmError, quoteId: c.crmQuoteId },
  }
}

/** One button press, for whoever was already allowed to press it. */
/**
 * What the signing device may send, per agreement. The public link needs no
 * login, so whoever holds it could sign a made-up agreement and use its done
 * screen to send mail in XTRA's name: the device therefore reaches only the
 * signer's own contact and the office, a few times. Staff, signed in, are not
 * bound by this.
 */
const DEVICE_MAX = { resend: 3, office: 5 }

async function deviceRefusal(contractId: string, action: ContractAction, body: Record<string, unknown>): Promise<string | null> {
  if (action !== 'resend' && action !== 'office') return null
  const db = getDb()
  const [c] = await db.select({ organizationId: schema.contracts.organizationId, agentId: schema.contracts.agentId }).from(schema.contracts).where(eq(schema.contracts.id, contractId)).limit(1)
  if (!c) return 'ההסכם לא נמצא.'
  if (action === 'office') {
    const to = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const office = (await officeEmail(c.organizationId)).toLowerCase()
    const [agent] = c.agentId ? await db.select({ email: schema.contractAgents.email }).from(schema.contractAgents).where(eq(schema.contractAgents.id, c.agentId)).limit(1) : []
    const domain = office.split('@')[1]
    const allowed = to === office || to === agent?.email?.toLowerCase() || (Boolean(domain) && to.endsWith(`@${domain}`))
    if (!allowed) return `מהמכשיר הזה אפשר לשלוח רק לכתובות של המשרד${domain ? ` (‎@${domain}‎)` : ''}. לכתובת אחרת שולחים ממסך ההסכמים ב-XTRA Sign.`
  }
  // Takes one of the agreement's few sends, in a single update: parallel requests cannot share a slot.
  const counter = action === 'resend' ? schema.contracts.deviceResends : schema.contracts.deviceOfficeSends
  const [slot] = await db
    .update(schema.contracts)
    .set(action === 'resend' ? { deviceResends: sql`${counter} + 1` } : { deviceOfficeSends: sql`${counter} + 1` })
    .where(and(eq(schema.contracts.id, contractId), lt(counter, DEVICE_MAX[action])))
    .returning({ id: schema.contracts.id })
  return slot ? null : 'הגעתם למספר השליחות האפשרי מהמכשיר הזה. לשליחה נוספת היכנסו למסך ההסכמים ב-XTRA Sign.'
}

export async function runContractAction(contractId: string, action: ContractAction, body: Record<string, unknown>, from: 'staff' | 'device' = 'staff'): Promise<{ ok: true; status: ContractStatus } | { ok: false; message: string; status: ContractStatus | null }> {
  let failure: string | null = from === 'device' ? await deviceRefusal(contractId, action, body) : null
  if (!failure) {
    const done = action === 'resend' ? await resendToSigner(contractId) : action === 'office' ? await sendToOffice(contractId, typeof body.email === 'string' ? body.email : '') : action === 'crm' ? await saveContractToCrm(contractId) : null
    if (done && !done.ok) failure = done.message
  }
  const status = await contractStatus(contractId)
  if (failure || !status) return { ok: false, message: failure ?? 'ההסכם לא נמצא.', status }
  return { ok: true, status }
}
