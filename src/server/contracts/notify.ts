import { eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { byRole, type ContractDefinition, type ContractValues } from '@/lib/contracts/definition'
import { getDb, schema } from '@/server/db'
import { publicBaseUrl } from '@/server/http/public-url'
import { log } from '@/server/log'
import type { EmailBrand } from '@/server/mail/brand'
import { renderEmail } from '@/server/mail/render'
import { NoticeEmail, SignedConfirmationEmail } from '@/server/mail/templates'
import { InforuEmailProvider, InforuSmsProvider } from '@/server/notifications/inforu'
import type { NotificationProvider } from '@/server/notifications/types'
import { getStorage } from '@/server/storage/blob'

/**
 * What a signed agreement says to whom: the signer gets the PDF by email and
 * the link by SMS; the agent who collected it hears that it is in; the office
 * gets a copy when someone asks for one. Every attempt is recorded on the
 * agreement, sent or not, so the screens tell the truth about it.
 */

export const DEFAULT_OFFICE_EMAIL = 'giftcard1@xtra.co.il'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type ContractMessage = { to: string; channel: 'email' | 'sms'; kind: 'signer' | 'agent' | 'office'; ok: boolean; at: string; error?: string }
export type Providers = { sms: Pick<NotificationProvider, 'send'>; email: Pick<NotificationProvider, 'send'> }
const defaultProviders = (): Providers => ({ sms: new InforuSmsProvider(), email: new InforuEmailProvider() })

const XTRA: EmailBrand = { name: 'XTRA', logoUrl: null, color: '#f7414b', headerBackground: '#ffffff', supportEmail: 'giftcard@xtra.co.il' }
const brand = (): EmailBrand => ({ ...XTRA, logoUrl: `${publicBaseUrl()}/xtra-logo.png` })

type Loaded = {
  c: typeof schema.contracts.$inferSelect
  def: ContractDefinition
  values: ContractValues
  agent: { name: string; email: string | null; mobile: string | null } | null
  link: string
  fileName: string
}

async function load(contractId: string): Promise<Loaded | null> {
  const [row] = await getDb()
    .select({ c: schema.contracts, agentName: schema.contractAgents.name, agentEmail: schema.contractAgents.email, agentMobile: schema.contractAgents.mobile, sender: { name: schema.users.name, email: schema.users.email, phone: schema.users.phone } })
    .from(schema.contracts)
    .leftJoin(schema.contractAgents, eq(schema.contractAgents.id, schema.contracts.agentId))
    .leftJoin(schema.users, eq(schema.users.id, schema.contracts.sentBy))
    .where(eq(schema.contracts.id, contractId))
    .limit(1)
  if (!row) return null
  const def = row.c.definition as ContractDefinition
  return {
    c: row.c,
    def,
    values: row.c.values as ContractValues,
    // A private link has no agent: the staff member who sent it hears that it was signed.
    agent: row.agentName ? { name: row.agentName, email: row.agentEmail, mobile: row.agentMobile } : row.sender?.name ? { name: row.sender.name, email: row.sender.email, mobile: row.sender.phone } : null,
    link: `${publicBaseUrl()}/c/signed/${row.c.accessToken}`,
    fileName: `${def.title}${row.c.businessName ? ` - ${row.c.businessName}` : ''}.pdf`.replace(/[\\/:*?"<>|]/g, ''),
  }
}

async function record(contractId: string, messages: ContractMessage[]) {
  if (!messages.length) return
  await getDb()
    .update(schema.contracts)
    .set({ messages: sql`${schema.contracts.messages} || ${JSON.stringify(messages)}::jsonb` })
    .where(eq(schema.contracts.id, contractId))
}

const dateHe = (d: Date) => d.toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' })

function facts(x: Loaded) {
  return [
    { label: 'עסק', value: x.c.businessName ?? '' },
    { label: 'ח.פ', value: x.c.taxId ?? '' },
    { label: 'חותם', value: x.c.signerName ?? '' },
    { label: 'תאריך', value: dateHe(x.c.signedAt) },
    ...(x.agent ? [{ label: 'הוחתם ע"י', value: x.agent.name }] : []),
  ].filter((f) => f.value)
}

async function attempt(kind: ContractMessage['kind'], channel: ContractMessage['channel'], to: string, send: () => Promise<{ ok: boolean; error?: string }>): Promise<ContractMessage> {
  try {
    const r = await send()
    return { to, channel, kind, ok: r.ok, at: new Date().toISOString(), ...(r.ok ? {} : { error: r.error }) }
  } catch (error) {
    return { to, channel, kind, ok: false, at: new Date().toISOString(), error: String(error) }
  }
}

async function toSigner(x: Loaded, providers: Providers, pdf: Buffer): Promise<ContractMessage[]> {
  const out: ContractMessage[] = []
  const email = x.c.email
  const mobile = x.c.mobile
  const contact = byRole(x.def, x.values, 'contactName') || x.c.signerName || ''
  if (email) {
    const mail = await renderEmail(
      `${x.def.title} — העותק החתום שלכם`,
      createElement(SignedConfirmationEmail, {
        brand: brand(),
        title: 'ההסכם נחתם. תודה שהצטרפתם!',
        body: `${contact ? `שלום ${contact},\n` : ''}מצורף העותק החתום של ${x.def.title}. אפשר גם לפתוח אותו בכל עת מהקישור.`,
        cta: 'לצפייה בהסכם החתום',
        downloadUrl: x.link,
        facts: facts(x),
        organizationName: 'XTRA',
      }),
    )
    out.push(await attempt('signer', 'email', email, () => providers.email.send({ to: email, subject: mail.subject, html: mail.html, text: mail.text, recipientName: contact, fromName: 'XTRA', attachments: [{ name: x.fileName, contentType: 'application/pdf', data: pdf }] })))
  }
  if (mobile) {
    const text = `${contact ? `שלום ${contact}, ` : ''}תודה שהצטרפתם ל-XTRA! ${x.def.title} נחתם. העותק החתום כאן: ${x.link}`
    out.push(await attempt('signer', 'sms', mobile, () => providers.sms.send({ to: mobile, text })))
  }
  return out
}

async function toAgent(x: Loaded, providers: Providers): Promise<ContractMessage[]> {
  if (!x.agent) return []
  const out: ContractMessage[] = []
  const staffUrl = `${publicBaseUrl()}/contracts`
  if (x.agent.email) {
    const to = x.agent.email
    const mail = await renderEmail(
      `${x.c.businessName ?? 'ספק'} חתם על ${x.def.title}`,
      createElement(NoticeEmail, { brand: brand(), title: `${x.c.businessName ?? 'ספק'} חתם`, body: `ההסכם שהחתמת נשמר, והעותק נשלח לספק.`, facts: facts(x), ctaLabel: 'לרשימת ההסכמים', ctaUrl: staffUrl }),
    )
    out.push(await attempt('agent', 'email', to, () => providers.email.send({ to, subject: mail.subject, html: mail.html, text: mail.text, recipientName: x.agent!.name, fromName: 'XTRA Sign' })))
  }
  if (x.agent.mobile) {
    const to = x.agent.mobile
    out.push(await attempt('agent', 'sms', to, () => providers.sms.send({ to, text: `${x.c.businessName ?? 'ספק'} חתם על ${x.def.title}. ההסכם נשמר ב-XTRA Sign.` })))
  }
  return out
}

/** Right after signing: the signer and the agent. Never throws — the agreement is signed either way. */
export async function notifySigned(contractId: string, providers: Providers = defaultProviders()): Promise<void> {
  try {
    const x = await load(contractId)
    if (!x) return
    const pdf = await getStorage().get(x.c.pdfKey)
    const sent = [...(await toSigner(x, providers, pdf)), ...(await toAgent(x, providers))]
    await record(contractId, sent)
  } catch (error) {
    log.error('contract notify failed', { contractId, error: String(error) })
  }
}

export type SendResult = { ok: true; sent: ContractMessage[] } | { ok: false; message: string; sent?: ContractMessage[] }

/** The "send again to the supplier" button. */
export async function resendToSigner(contractId: string, providers: Providers = defaultProviders()): Promise<SendResult> {
  const x = await load(contractId)
  if (!x) return { ok: false, message: 'ההסכם לא נמצא.' }
  if (!x.c.email && !x.c.mobile) return { ok: false, message: 'אין לספק מייל או נייד.' }
  const sent = await toSigner(x, providers, await getStorage().get(x.c.pdfKey))
  await record(contractId, sent)
  return sent.some((m) => m.ok) ? { ok: true, sent } : { ok: false, message: 'השליחה לא הצליחה. נסו שוב בעוד רגע.', sent }
}

/** The "send to the office" button: any address, the organisation's default offered first. */
export async function sendToOffice(contractId: string, address: string, providers: Providers = defaultProviders()): Promise<SendResult> {
  const to = address.trim().toLowerCase()
  if (!EMAIL.test(to) || to.length > 200) return { ok: false, message: 'כתובת המייל אינה תקינה.' }
  const x = await load(contractId)
  if (!x) return { ok: false, message: 'ההסכם לא נמצא.' }
  const mail = await renderEmail(
    `${x.def.title} חתום — ${x.c.businessName ?? ''}`.trim(),
    createElement(NoticeEmail, { brand: brand(), title: `${x.def.title} חתום`, body: 'ההסכם החתום מצורף.', facts: facts(x), ctaLabel: 'לצפייה בהסכם', ctaUrl: x.link }),
  )
  const pdf = await getStorage().get(x.c.pdfKey)
  const sent = [await attempt('office', 'email', to, () => providers.email.send({ to, subject: mail.subject, html: mail.html, text: mail.text, fromName: 'XTRA Sign', attachments: [{ name: x.fileName, contentType: 'application/pdf', data: pdf }] }))]
  await record(contractId, sent)
  return sent[0].ok ? { ok: true, sent } : { ok: false, message: 'השליחה לא הצליחה. נסו שוב בעוד רגע.', sent }
}

// ── the private link ─────────────────────────────────────────────────────

/** The words of the invitation and the reminder. The staff preview shows the same ones. */
export function inviteTexts(def: ContractDefinition, values: ContractValues, kind: 'invite' | 'reminder', link: string) {
  const contact = byRole(def, values, 'contactName')
  const hello = contact ? `שלום ${contact}, ` : ''
  return kind === 'reminder'
    ? {
        sms: `${hello}תזכורת: ${def.title} מחכה לחתימה שלך. הסיכום וההסכם המלא כאן: ${link}`,
        subject: `תזכורת: ${def.title} מחכה לחתימה`,
        title: 'ההסכם עדיין מחכה לחתימה',
        body: 'בקישור מופיעים סיכום ההסכם והנוסח המלא. בודקים את הפרטים וחותמים באותו עמוד.',
      }
    : {
        sms: `${hello}${def.title} מוכן. הסיכום וההסכם המלא כאן, לקריאה ולחתימה: ${link}`,
        subject: `${def.title}: לקריאה ולחתימה`,
        title: `${hello}ההסכם שלכם מוכן`,
        body: 'בקישור מופיעים סיכום ההסכם והנוסח המלא. בודקים את הפרטים וחותמים באותו עמוד.',
      }
}

/** The link to sign, by SMS and by email: the first sending or a reminder. Recorded on the invite, sent or not. */
export async function sendInviteMessages(inviteId: string, kind: 'invite' | 'reminder', providers: Providers = defaultProviders()): Promise<ContractMessage[]> {
  const [row] = await getDb().select().from(schema.contractInvites).where(eq(schema.contractInvites.id, inviteId)).limit(1)
  if (!row) return []
  const def = row.definition as ContractDefinition
  const contact = byRole(def, row.values as ContractValues, 'contactName')
  const link = `${publicBaseUrl()}/c/i/${row.token}`
  const t = inviteTexts(def, row.values as ContractValues, kind, link)
  const out: ContractMessage[] = []
  if (row.mobile) out.push(await attempt('signer', 'sms', row.mobile, () => providers.sms.send({ to: row.mobile!, text: t.sms })))
  if (row.email) {
    const mail = await renderEmail(
      t.subject,
      createElement(NoticeEmail, { brand: brand(), title: t.title, body: t.body, facts: row.businessName ? [{ label: 'עסק', value: row.businessName }] : [], ctaLabel: 'לקריאת ההסכם ולחתימה', ctaUrl: link }),
    )
    out.push(await attempt('signer', 'email', row.email, () => providers.email.send({ to: row.email!, subject: mail.subject, html: mail.html, text: mail.text, recipientName: contact, fromName: 'XTRA' })))
  }
  if (out.length) {
    await getDb()
      .update(schema.contractInvites)
      .set({ messages: sql`${schema.contractInvites.messages} || ${JSON.stringify(out)}::jsonb` })
      .where(eq(schema.contractInvites.id, inviteId))
  }
  return out
}

// ── the office address ───────────────────────────────────────────────────

export async function officeEmail(organizationId: string): Promise<string> {
  const [org] = await getDb().select({ config: schema.organizations.contractConfig }).from(schema.organizations).where(eq(schema.organizations.id, organizationId)).limit(1)
  const v = (org?.config as { officeEmail?: unknown } | null)?.officeEmail
  return typeof v === 'string' && EMAIL.test(v) ? v : DEFAULT_OFFICE_EMAIL
}

export async function saveOfficeEmail(organizationId: string, address: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const to = address.trim().toLowerCase()
  if (!EMAIL.test(to) || to.length > 200) return { ok: false, message: 'כתובת המייל אינה תקינה.' }
  await getDb()
    .update(schema.organizations)
    .set({ contractConfig: sql`coalesce(${schema.organizations.contractConfig}, '{}'::jsonb) || ${JSON.stringify({ officeEmail: to })}::jsonb` })
    .where(eq(schema.organizations.id, organizationId))
  return { ok: true }
}
