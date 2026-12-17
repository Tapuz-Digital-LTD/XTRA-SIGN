'use client'

/**
 * What happens after a signature, on one screen: what was sent automatically
 * (as it really went), and the buttons — download, WhatsApp, send again, send
 * to the office, save to Fireberry. Used by the signing device's done screen
 * and by the staff list; only the endpoint and its credential differ.
 */
import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Database, Download, LoaderCircle, Mail, MessageCircle, Send, X } from 'lucide-react'

type Message = { to: string; channel: 'email' | 'sms'; kind: 'signer' | 'agent' | 'office'; ok: boolean; at: string }
type Status = {
  messages: Message[]
  officeEmail: string
  crm: { available: boolean; savedAt: string | null; createdSupplier: boolean | null; error: string | null; quoteId: string | null }
}
export type AfterSignInfo = { title: string; businessName: string; contactName: string; mobile: string; link: string; pdfHref: string; fileName: string }

const CHANNEL = { email: 'מייל', sms: 'SMS' }
const WHO = { signer: 'לספק', agent: 'לסוכן', office: 'למשרד' }
const Spin = () => <LoaderCircle size={20} className="spin" aria-hidden />

export function AfterSign({ endpoint, credential, info, wait = true }: { endpoint: string; credential?: Record<string, string>; info: AfterSignInfo; wait?: boolean }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null)
  const [office, setOffice] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, boolean>>({})
  const tries = useRef(0)
  const [gaveUp, setGaveUp] = useState(false)

  const call = async (action: string, extra: Record<string, unknown> = {}) => {
    const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...credential, ...extra }) })
    const body = (await res.json().catch(() => null)) as { status?: Status | null; error?: { message?: string } } | null
    if (body?.status) setStatus(body.status)
    return { ok: res.ok, message: body?.error?.message }
  }

  // The automatic messages go out after the response; look until they are recorded.
  useEffect(() => {
    let stop = false
    const tick = async () => {
      if (stop) return
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status', ...credential }) })
      const body = (await res.json().catch(() => null)) as { status?: Status } | null
      if (stop || !body?.status) return
      setStatus(body.status)
      tries.current++
      if (!wait || body.status.messages.length > 0) return
      if (tries.current < 12) setTimeout(tick, 2000)
      else setGaveUp(true)
    }
    tick()
    return () => {
      stop = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per screen
  }, [endpoint])

  const act = async (key: string, action: string, ok: string, extra: Record<string, unknown> = {}) => {
    setBusy(key)
    const r = await call(action, extra)
    setBusy(null)
    if (r.ok) setDone((d) => ({ ...d, [key]: true }))
    setToast(r.ok ? { text: ok } : { text: r.message ?? 'הפעולה לא הצליחה', bad: true })
    setTimeout(() => setToast(null), 3600)
  }

  const auto = status?.messages.filter((m) => m.kind !== 'office') ?? []
  const waiting = wait && status !== null && auto.length === 0 && !gaveUp
  const officeTo = office ?? status?.officeEmail ?? ''
  const phone = info.mobile.replace(/\D/g, '').replace(/^0/, '972')
  const wa = `https://wa.me/${phone}?text=${encodeURIComponent(`${info.contactName ? `שלום ${info.contactName}, ` : 'שלום, '}תודה שהצטרפתם ל-XTRA! ${info.title} נחתם. העותק החתום כאן: ${info.link}`)}`
  const crm = status?.crm

  return (
    <>
      <ul className="sa-auto" aria-live="polite">
        {status === null || waiting ? (
          <li>
            <LoaderCircle size={16} className="spin" aria-hidden /> שולחים לספק את ההסכם במייל וב-SMS…
          </li>
        ) : auto.length === 0 ? (
          <li>לא נשלחו הודעות אוטומטיות.</li>
        ) : (
          auto.map((m, i) => (
            <li key={i} className={m.ok ? undefined : 'bad'}>
              {m.ok ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />} {m.ok ? 'נשלח' : 'לא נשלח'} {CHANNEL[m.channel]} {WHO[m.kind]}{' '}
              <span className="ltr">{m.to.replace(/^\+972/, '0')}</span>
            </li>
          ))
        )}
      </ul>

      <div className="sa-tiles">
        <a className="sa-tile" href={`${info.pdfHref}?download=1`}>
          <span className="ti">
            <Download size={20} aria-hidden />
          </span>
          <span>
            <span className="tt">הורדת PDF</span>
            <span className="dd">ההסכם החתום, כקובץ</span>
          </span>
        </a>
        <a className="sa-tile" href={wa} target="_blank" rel="noreferrer">
          <span className="ti wa">
            <MessageCircle size={20} aria-hidden />
          </span>
          <span>
            <span className="tt">שליחה בווטסאפ</span>
            <span className="dd">נפתח ווטסאפ עם הודעה מוכנה וקישור להסכם</span>
          </span>
        </a>
        <button type="button" className={`sa-tile ${done.resend ? 'okk' : ''}`} disabled={busy === 'resend'} onClick={() => act('resend', 'resend', 'נשלח שוב לספק')}>
          <span className="ti">{busy === 'resend' ? <Spin /> : done.resend ? <Check size={20} aria-hidden /> : <Send size={20} aria-hidden />}</span>
          <span>
            <span className="tt">{done.resend ? 'נשלח שוב לספק' : 'שליחה חוזרת לספק'}</span>
            <span className="dd">מייל עם ה-PDF + SMS עם קישור</span>
          </span>
        </button>
        <button
          type="button"
          className={`sa-tile ${crm?.savedAt ? 'okk' : ''}`}
          disabled={!crm?.available || Boolean(crm?.savedAt) || busy === 'crm'}
          onClick={() => act('crm', 'crm', 'נשמר ב-Fireberry')}
        >
          <span className="ti">{busy === 'crm' ? <Spin /> : crm?.savedAt ? <Check size={20} aria-hidden /> : <Database size={20} aria-hidden />}</span>
          <span>
            <span className="tt">{crm?.savedAt ? 'נשמר ב-Fireberry' : 'שמירה ב-Fireberry'}</span>
            <span className="dd">
              {crm?.savedAt
                ? `${crm.createdSupplier ? 'נפתח ספק חדש' : 'עודכן ספק קיים'} · הצעת מחיר חתומה + PDF`
                : crm && !crm.available
                  ? 'Fireberry לא מחובר כאן'
                  : crm?.error
                    ? 'השמירה הקודמת לא הושלמה — אפשר לנסות שוב'
                    : 'לפי ח.פ: ספק קיים או חדש, + הצעת מחיר חתומה'}
            </span>
          </span>
        </button>
        <div className={`sa-tile wide ${done.office ? 'okk' : ''}`}>
          <span className="ti">{done.office ? <Check size={20} aria-hidden /> : <Mail size={20} aria-hidden />}</span>
          <span style={{ flex: 1 }}>
            <label htmlFor="office" className="tt">
              {done.office ? 'נשלח למשרד' : 'שליחה למשרד'}
            </label>
            <span className="sa-office">
              <input
                id="office"
                className="sa-input ltr"
                type="email"
                value={officeTo}
                onChange={(e) => {
                  setOffice(e.target.value)
                  setDone((d) => ({ ...d, office: false }))
                }}
              />
              <button type="button" className="sa-btn blue sm" disabled={busy === 'office' || !officeTo} onClick={() => act('office', 'office', `נשלח ל-${officeTo}`, { email: officeTo })}>
                {busy === 'office' ? <Spin /> : 'שליחה'}
              </button>
            </span>
          </span>
        </div>
      </div>
      {toast && (
        <div className={`sa-toast ${toast.bad ? 'bad' : ''}`} role="status" aria-live="polite">
          {toast.bad && <CircleAlert size={16} aria-hidden style={{ verticalAlign: '-3px', marginInlineEnd: 6 }} />}
          {toast.text}
        </div>
      )}
    </>
  )
}
