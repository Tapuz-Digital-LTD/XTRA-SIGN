'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { RemindButton } from '@/components/RemindButton'
import { StatusBadge } from '@/components/StatusBadge'
import { CHANNEL_WORD, api, errorBox, errorText, formatWhen, input, primary, secondary, type Channel } from '@/components/ops-forms/shared'
import type { EmbedContext } from '@/lib/embed'
import type { AgreementStatus } from '@/lib/status'
import { toIsraeliNationalFormat } from '@/lib/phone'
import { EmbedFrame } from './EmbedFrame'
import { OpenDashboard } from './OpenDashboard'

/**
 * Inside a CRM supplier card: send this supplier an agreement to sign, and see
 * where the ones already sent stand. The sending itself is the dashboard's
 * quick send; nothing here is a second way to send.
 */
type Supplier = { id: string; name: string; contactName: string | null; contactPhone: string | null; contactEmail: string | null }
type Doc = { id: string; title: string; status: AgreementStatus; at: string; hasPhone: boolean; hasEmail: boolean }
type Sent = { delivered?: boolean; deliveryError?: string | null; whatsapp?: { sendId: string; url: string } | null }
type Props = { recordRef: string | null; supplier: Supplier | null; templates: { id: string; name: string }[]; documents: Doc[] }

const CHANNELS: Channel[] = ['sms', 'email', 'whatsapp']

export function EmbedSupplier({ frame, ...props }: Props & { frame: { signedIn: boolean; origins: string[]; panels: string[]; retried: boolean; publicUrl: string } }) {
  return (
    <EmbedFrame {...frame} needsRecord={!props.recordRef}>
      {(context) => (props.recordRef ? <SupplierPanel {...props} recordRef={props.recordRef} context={context} /> : null)}
    </EmbedFrame>
  )
}

function SupplierPanel({ recordRef, supplier, templates, documents, context }: Props & { recordRef: string; context: EmbedContext }) {
  const router = useRouter()
  const [loadError, setLoadError] = useState<string | null>(null)
  const [templateId, setTemplateId] = useState(templates.length === 1 ? templates[0].id : '')
  const can = (channel: Channel) => Boolean(channel === 'email' ? supplier?.contactEmail : supplier?.contactPhone)
  const [channel, setChannel] = useState<Channel>(supplier?.contactPhone ? 'sms' : 'email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)
  const [confirmed, setConfirmed] = useState<boolean | null>(null)
  // One id per press: a double click sends one agreement.
  const operationId = useRef<string>(crypto.randomUUID())
  const asked = useRef(false)

  // A supplier the import has not brought over yet: fetch this one card, then render again.
  useEffect(() => {
    if (supplier || asked.current) return
    asked.current = true
    void api('/api/embed/supplier', 'POST', { ref: recordRef, claimed: context.supplier ?? {} }).then((result) => (result.ok ? router.refresh() : setLoadError(errorText(result, 'לא הצלחנו לטעון את הספק.'))))
  }, [supplier, recordRef, context.supplier, router])

  if (!supplier) {
    return loadError ? (
      <p role="alert" className={`m-4 ${errorBox}`}>
        {loadError}
      </p>
    ) : (
      <p role="status" className="p-6 text-center text-sm text-muted">
        טוען את הספק…
      </p>
    )
  }

  async function send() {
    if (!templateId) return setError('בחרו איזה הסכם לשלוח.')
    setError(null)
    setBusy(true)
    const result = await api<Sent & { ok?: boolean }>('/api/quick-send', 'POST', { operationId: operationId.current, recipient: { companyId: supplier!.id }, templateId, channel })
    setBusy(false)
    if (!result.ok || !result.data?.ok) return setError(errorText(result, 'השליחה נכשלה. נסו שוב.'))
    setSent(result.data)
    operationId.current = crypto.randomUUID()
    if (result.data.whatsapp) window.open(result.data.whatsapp.url, '_blank', 'noopener')
    router.refresh()
  }

  async function confirmWhatsapp(ok: boolean) {
    if (!sent?.whatsapp) return
    await api(`/api/sends/${sent.whatsapp.sendId}/confirm`, 'POST', { sent: ok })
    setConfirmed(ok)
    router.refresh()
  }

  const reachable = can('sms') || can('email')
  const phone = supplier.contactPhone ? (toIsraeliNationalFormat(supplier.contactPhone) ?? supplier.contactPhone) : null

  return (
    <main className="flex min-h-dvh flex-col gap-4 bg-bg p-4 text-fg">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-lg font-bold">שליחת הסכם לחתימה</h1>
          <OpenDashboard to={`/companies/${supplier.id}`} />
        </div>
        <p className="mt-1 text-sm text-muted">
          אל {supplier.contactName ? `${supplier.contactName}, ` : ''}
          {supplier.name}
          {phone ? (
            <>
              {' · '}
              <span dir="ltr">{phone}</span>
            </>
          ) : null}
          {supplier.contactEmail ? (
            <>
              {' · '}
              <span dir="ltr">{supplier.contactEmail}</span>
            </>
          ) : null}
        </p>

        {!reachable ? (
          <p className={`mt-3 ${errorBox}`}>לכרטיס הספק אין טלפון ואין מייל של איש קשר. השלימו אותם ב-Fireberry כדי לשלוח.</p>
        ) : templates.length === 0 ? (
          <p className="mt-3 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-muted">
            עוד אין הסכם מוכן לשליחה. מנהל המערכת מוסיף אותו פעם אחת, ואז הוא יופיע כאן.
          </p>
        ) : sent ? (
          <div className="mt-3" role="status">
            {sent.whatsapp ? (
              confirmed === null ? (
                <>
                  <p className="text-sm">ההסכם מוכן, והשיחה נפתחה בוואטסאפ. ההודעה נשלחה?</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={primary} onClick={() => void confirmWhatsapp(true)}>
                      כן, נשלחה
                    </button>
                    <button type="button" className={secondary} onClick={() => void confirmWhatsapp(false)}>
                      לא נשלחה
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-sm">{confirmed ? 'נרשם: ההסכם נשלח בוואטסאפ.' : 'נרשם שההודעה לא נשלחה. אפשר לשלוח תזכורת מהרשימה למטה.'}</p>
              )
            ) : sent.delivered === false ? (
              <p className={errorBox}>ההסכם נוצר, אבל ההודעה לא יצאה{sent.deliveryError ? `: ${sent.deliveryError}` : '.'} אפשר לשלוח שוב מהרשימה למטה.</p>
            ) : (
              <p className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">ההסכם נשלח לחתימה ב{CHANNEL_WORD[channel] === 'SMS' ? '־SMS' : CHANNEL_WORD[channel]}.</p>
            )}
            <button type="button" className={`mt-3 ${secondary}`} onClick={() => (setSent(null), setConfirmed(null))}>
              שליחת הסכם נוסף
            </button>
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-3">
            <label className="block text-sm">
              <span className="font-medium">איזה הסכם?</span>
              <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={`mt-1 ${input}`}>
                {templates.length > 1 ? <option value="">בחרו הסכם</option> : null}
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend className="text-sm font-medium">איך לשלוח?</legend>
              <div className="mt-1 flex flex-wrap gap-2">
                {CHANNELS.map((c) => (
                  <label key={c} className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm ${channel === c ? 'border-brand' : 'border-line'} ${can(c) ? 'cursor-pointer' : 'opacity-50'}`}>
                    <input type="radio" name="channel" checked={channel === c} disabled={!can(c)} onChange={() => setChannel(c)} />
                    {CHANNEL_WORD[c]}
                  </label>
                ))}
              </div>
            </fieldset>
            {error ? (
              <p role="alert" className={errorBox}>
                {error}
              </p>
            ) : null}
            <div>
              <button type="button" disabled={busy} onClick={() => void send()} className={primary}>
                {busy ? 'שולחים…' : 'שליחה לחתימה'}
              </button>
            </div>
          </div>
        )}
      </section>

      <section>
        <h2 className="text-sm font-semibold text-muted">הסכמים שנשלחו לספק</h2>
        {documents.length === 0 ? (
          <p className="mt-2 rounded-[var(--radius-card)] border border-dashed border-line bg-surface px-4 py-8 text-center text-sm text-muted">עוד לא נשלח הסכם לספק הזה.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface px-4 py-3 text-sm">
                <div className="min-w-0">
                  <span className="font-semibold">{d.title}</span>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-muted">
                    <StatusBadge status={d.status} />
                    <span suppressHydrationWarning>{formatWhen(d.at)}</span>
                  </div>
                </div>
                {d.status === 'sent' || d.status === 'viewed' ? <RemindButton documentId={d.id} hasPhone={d.hasPhone} hasEmail={d.hasEmail} /> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
