'use client'

import { toIsraeliNationalFormat } from '@/lib/phone'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { CopyButton } from '@/components/ui/CopyButton'
import { Drawer } from '@/components/ui/Drawer'
import type { OpsQuestion } from '@/lib/ops-form'
import type { OpsFormConfig } from '@/server/ops-forms/ops-forms'
import { AddRow, AddressList, CHANNEL_WORD, Switch, api, errorBox, errorText, input, primary, secondary, textLink, type Channel } from './shared'

/**
 * "שליחת טופס ללקוח": who the customer is, where to reach them, what to ask.
 *
 * SMS and email leave from the server on the one press. WhatsApp cannot be
 * sent for the rep: each number opens on their own phone with the message
 * ready, and every "sent" they confirm opens the next (the queue of
 * InviteDialog). With no channel at all the form is only created, and its
 * link copied.
 */
type SendRow = { channel: Channel; to: string; ok: boolean; sendId?: string; state?: string; message?: string; whatsapp?: { sendId: string; url: string; text: string } }
type WaState = 'ready' | 'opened' | 'sent' | 'not_sent'
type Created = { id: string; link: string; sends: SendRow[]; copied: boolean | null }

const CHANNELS: Channel[] = ['sms', 'email', 'whatsapp']
const clean = (list: string[]) => [...new Set(list.map((v) => v.trim()).filter(Boolean))]

/** Mounted only while open, so every opening starts clean. */
export type OpsPrefill = { customerName?: string | null; orderNumber?: string | null; contactName?: string | null; phones?: string[]; emails?: string[] }
const some = (list?: string[]) => (list?.length ? list.slice(0, 5) : [''])

export function NewOpsFormDrawer({ config, onClose, prefill, externalRef }: { config: OpsFormConfig; onClose: () => void; /** What the CRM record already knows; every field stays editable. */ prefill?: OpsPrefill; /** The CRM record the form is sent from. */ externalRef?: string }) {
  const router = useRouter()
  const [customerName, setCustomerName] = useState(prefill?.customerName ?? '')
  const [orderNumber, setOrderNumber] = useState(prefill?.orderNumber ?? '')
  const [contactName, setContactName] = useState(prefill?.contactName ?? '')
  const [phones, setPhones] = useState<string[]>(some(prefill?.phones))
  const [emails, setEmails] = useState<string[]>(some(prefill?.emails))
  /** What the rep chose explicitly. A channel they never touched is on as soon as it has an address (WhatsApp: only when chosen). */
  const [choice, setChoice] = useState<Partial<Record<Channel, boolean>>>({})
  const [questions, setQuestions] = useState<OpsQuestion[]>(config?.questions ?? [])
  /** The questions added here, for this form only (a default question may be custom too, and is not ours to drop). */
  const [added, setAdded] = useState<string[]>([])
  const [autoReminders, setAutoReminders] = useState(true)
  const [busy, setBusy] = useState<'send' | 'copy' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<Created | null>(null)
  const [wa, setWa] = useState<Record<string, WaState>>({})
  /** An SMS the rep sent instead of a WhatsApp that did not go, by the WhatsApp send's id. */
  const [instead, setInstead] = useState<Record<string, { ok: boolean; message?: string }>>({})
  const [waBusy, setWaBusy] = useState(false)
  // One id per action: it keys every send of this press, so a double press sends once.
  const operationId = useRef<string>(crypto.randomUUID())

  const cleanPhones = clean(phones)
  const cleanEmails = clean(emails)
  const available = (channel: Channel) => (channel === 'email' ? cleanEmails.length > 0 : cleanPhones.length > 0)
  const on = (c: Channel) => choice[c] ?? c !== 'whatsapp'
  // A channel with nowhere to go does not count; typing a phone turns SMS on by itself, unless the rep turned it off.
  const channels = CHANNELS.filter((c) => on(c) && available(c))
  /** Exactly who will get a message on this press, in the words the rep reads before pressing. */
  const goingTo = channels.flatMap((c) => (c === 'email' ? cleanEmails : cleanPhones).map((to) => ({ key: `${c}:${to}`, word: CHANNEL_WORD[c], to: c === 'email' ? to : (toIsraeliNationalFormat(to) ?? to) })))

  const setQuestion = (id: string, patch: Partial<OpsQuestion>) => setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...patch } : q)))

  const waRows = (sends: SendRow[]) => sends.filter((s) => s.channel === 'whatsapp' && s.ok && s.whatsapp)
  function openChat(row: SendRow) {
    if (!row.whatsapp) return
    window.open(row.whatsapp.url, '_blank', 'noopener')
    setWa((s) => ({ ...s, [row.whatsapp!.sendId]: 'opened' }))
  }

  async function create(mode: 'send' | 'copy') {
    setError(null)
    setBusy(mode)
    const result = await api<{ ok?: boolean; id?: string; link?: string; sends?: SendRow[] }>('/api/ops-forms', 'POST', {
      operationId: operationId.current,
      ...(externalRef ? { externalRef } : {}),
      customerName,
      orderNumber,
      contactName,
      phones: cleanPhones,
      emails: cleanEmails,
      channels: mode === 'send' ? channels : [],
      questions,
      autoReminders,
    })
    if (!result.ok || !result.data?.ok || !result.data.id || !result.data.link) {
      setError(errorText(result, 'לא הצלחנו ליצור את הטופס. נסו שוב.'))
      setBusy(null)
      return
    }
    const sends = Array.isArray(result.data.sends) ? result.data.sends : []
    let copied: boolean | null = null
    if (mode === 'copy') {
      // After a request the browser may refuse the clipboard; the link is then shown with its own copy button.
      copied = await navigator.clipboard.writeText(result.data.link).then(
        () => true,
        () => false,
      )
    }
    setCreated({ id: result.data.id, link: result.data.link, sends, copied })
    setWa(Object.fromEntries(waRows(sends).map((r) => [r.whatsapp!.sendId, 'ready' as WaState])))
    // The first WhatsApp opens on the same press that sent everything else.
    const first = waRows(sends)[0]
    if (first) openChat(first)
    setBusy(null)
    router.refresh()
  }

  /** What the rep saw on their phone — and, on a "sent", the next number opens on the same tap. */
  async function confirmWa(row: SendRow, sent: boolean) {
    if (!row.whatsapp || !created) return
    const id = row.whatsapp.sendId
    setWa((s) => ({ ...s, [id]: sent ? 'sent' : 'not_sent' }))
    if (sent) {
      const next = waRows(created.sends).find((r) => r.whatsapp!.sendId !== id && (wa[r.whatsapp!.sendId] ?? 'ready') === 'ready')
      if (next) openChat(next)
    }
    // The mark is best effort; the row still shows what the rep chose.
    await api(`/api/sends/${id}/confirm`, 'POST', { sent })
    router.refresh()
  }

  /** WhatsApp did not go: the same words by SMS to the same number, and the WhatsApp marked not sent. */
  async function smsInstead(row: SendRow, index: number) {
    if (!row.whatsapp || !created) return
    setWaBusy(true)
    await confirmWa(row, false)
    const result = await api(`/api/ops-forms/${created.id}/send`, 'POST', { channel: 'sms', to: row.to, attemptKey: `${operationId.current}:sms-instead:${index}` })
    setInstead((s) => ({ ...s, [row.whatsapp!.sendId]: result.ok ? { ok: true } : { ok: false, message: errorText(result, 'השליחה נכשלה.') } }))
    setWaBusy(false)
    router.refresh()
  }

  const smsSent = (to: string) => Boolean(created?.sends.some((s) => s.channel === 'sms' && s.to === to && s.ok))
  const moreReady = (id: string) => Boolean(created && waRows(created.sends).some((r) => r.whatsapp!.sendId !== id && (wa[r.whatsapp!.sendId] ?? 'ready') === 'ready'))

  if (created) {
    const direct = created.sends.filter((s) => s.channel !== 'whatsapp')
    const chats = created.sends.filter((s) => s.channel === 'whatsapp')
    return (
      <Drawer
        open
        onClose={onClose}
        title={created.sends.some((s) => s.ok) ? 'הטופס נשלח' : 'הטופס נוצר'}
        footer={
          <button type="button" onClick={onClose} className={primary}>
            סגירה
          </button>
        }
      >
        <div className="space-y-4">
          {created.copied !== null ? (
            <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">
              {created.copied ? '✓ הקישור הועתק' : 'הטופס נוצר. העתיקו את הקישור מכאן:'}
            </p>
          ) : null}

          {/* What left the server, one line per message, each answering for itself. */}
          {direct.length > 0 ? (
            <ul className="space-y-2">
              {direct.map((s, i) => (
                <li key={`${s.channel}-${s.to}-${i}`} role={s.ok ? undefined : 'alert'} className={`rounded-lg border px-3 py-2 text-sm ${s.ok ? 'border-green-200 bg-green-50 text-green-900' : 'border-red-200 bg-red-50 text-red-900'}`}>
                  {s.ok ? '✓' : '✗'} {CHANNEL_WORD[s.channel] ?? s.channel} אל <span dir="ltr">{s.to.includes('@') ? s.to : (toIsraeliNationalFormat(s.to) ?? s.to)}</span>: {s.ok ? 'נשלח' : (s.message ?? 'השליחה נכשלה.')}
                </li>
              ))}
            </ul>
          ) : null}

          {/* WhatsApp: the rep's phone does the sending, one number at a time; each "sent" opens the next. */}
          {chats.length > 0 ? (
            <section className="rounded-lg border border-line bg-bg p-4" aria-labelledby="ops-wa">
              <h3 id="ops-wa" className="text-base font-semibold text-fg">
                וואטסאפ · {waRows(created.sends).filter((r) => wa[r.whatsapp!.sendId] === 'sent').length} מתוך {waRows(created.sends).length} נשלחו
              </h3>
              <p className="mt-1 text-sm text-muted">כל מספר נפתח אצלכם עם ההודעה מוכנה. אחרי שלחצתם שם על שליחה, סמנו כאן, והבא נפתח מיד.</p>
              <ol className="mt-3 space-y-3">
                {chats.map((row, index) => {
                  const id = row.whatsapp?.sendId ?? `failed-${index}`
                  const state: WaState | 'failed' = row.ok && row.whatsapp ? (wa[id] ?? 'ready') : 'failed'
                  const fallback = instead[id]
                  return (
                    <li key={id} className="rounded-lg border border-line bg-surface p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-base font-medium text-fg" dir="ltr">
                          {row.to}
                        </span>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${state === 'sent' ? 'bg-green-50 text-green-900' : state === 'not_sent' || state === 'failed' ? 'bg-red-50 text-red-900' : state === 'opened' ? 'bg-amber-50 text-amber-900' : 'bg-bg text-muted'}`}>
                          {state === 'ready' ? 'ממתין' : state === 'opened' ? 'נפתח אצלכם' : state === 'sent' ? '✓ נשלח' : state === 'not_sent' ? '✗ לא נשלח' : '✗ לא נפתח'}
                        </span>
                      </div>
                      {state === 'failed' ? <p className="mt-2 text-sm text-red-900">{row.message ?? 'לא הצלחנו להכין את ההודעה.'}</p> : null}
                      {state === 'ready' ? (
                        <button type="button" onClick={() => openChat(row)} className={`${secondary} mt-2 w-full`}>
                          פתיחת וואטסאפ למספר הזה
                        </button>
                      ) : null}
                      {state === 'opened' ? (
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <button type="button" disabled={waBusy} onClick={() => void confirmWa(row, true)} className={primary}>
                            {moreReady(id) ? 'כן, נשלח — פתח את הבא' : 'כן, ההודעה נשלחה'}
                          </button>
                          <button type="button" disabled={waBusy} onClick={() => void confirmWa(row, false)} className={secondary}>
                            לא נשלחה
                          </button>
                          <a href={row.whatsapp!.url} target="_blank" rel="noopener noreferrer" className={textLink}>
                            וואטסאפ לא נפתח? לחצו כאן
                          </a>
                          {!smsSent(row.to) && !fallback ? (
                            <button type="button" disabled={waBusy} onClick={() => void smsInstead(row, index)} className={textLink}>
                              {waBusy ? 'שולחים…' : 'שליחת SMS במקום'}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                      {state === 'not_sent' ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {fallback ? (
                            <span role={fallback.ok ? 'status' : 'alert'} className={`text-sm ${fallback.ok ? 'text-green-900' : 'text-red-900'}`}>
                              {fallback.ok ? '✓ נשלח ב־SMS במקום.' : `✗ ה־SMS לא יצא: ${fallback.message}`}
                            </span>
                          ) : (
                            <>
                              <button type="button" onClick={() => openChat(row)} className={textLink}>
                                פתיחה מחדש
                              </button>
                              {!smsSent(row.to) ? (
                                <button type="button" disabled={waBusy} onClick={() => void smsInstead(row, index)} className={textLink}>
                                  {waBusy ? 'שולחים…' : 'שליחת SMS במקום'}
                                </button>
                              ) : null}
                            </>
                          )}
                        </div>
                      ) : null}
                    </li>
                  )
                })}
              </ol>
            </section>
          ) : null}

          <div>
            <p className="text-sm font-medium text-fg">הקישור האישי של הלקוח</p>
            <p dir="ltr" className="mt-1 break-all text-start font-mono text-xs text-fg">
              {created.link}
            </p>
            <div className="mt-2">
              <CopyButton text={created.link} label="העתקת הקישור" />
            </div>
          </div>
        </div>
      </Drawer>
    )
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title="שליחת טופס ללקוח"
      footer={
        <div className="space-y-2">
          {error ? (
            <p role="alert" className={errorBox}>
              {error}
            </p>
          ) : null}
          {channels.length === 0 ? (
            <p className="text-sm text-muted">כדי לשלוח, הזינו טלפון או מייל וסמנו דרך שליחה. אפשר גם רק ליצור את הטופס ולהעתיק את הקישור.</p>
          ) : (
            // Said before the press: a test from a real quote must not reach a real customer by surprise.
            <div className="text-sm text-fg">
              <span className="font-semibold">יישלח אל:</span>
              {/* One address per chip, each number isolated left-to-right, so a Hebrew line cannot scramble it. */}
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {goingTo.map((g) => (
                  <li key={g.key} className="rounded-full bg-bg px-2.5 py-1">
                    {g.word}{' '}
                    <bdi dir="ltr" className="font-medium">
                      {g.to}
                    </bdi>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy !== null || channels.length === 0} onClick={() => void create('send')} className={primary}>
              {busy === 'send' ? 'שולחים…' : 'שליחה ללקוח'}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => void create('copy')} className={secondary}>
              {busy === 'copy' ? 'יוצרים…' : 'יצירה והעתקת קישור'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium text-fg">שם הלקוח</span>
            <span className="block text-xs text-muted">אם ריק, הלקוח ימלא</span>
            <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className={`${input} mt-1`} maxLength={200} autoComplete="off" />
          </label>
          <label className="block text-sm">
            <span className="font-medium text-fg">מספר הזמנה</span>
            <span className="block text-xs text-muted">אם ריק, הלקוח ימלא</span>
            <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} className={`${input} mt-1`} maxLength={60} autoComplete="off" dir="ltr" />
          </label>
        </div>
        <label className="block text-sm">
          <span className="font-medium text-fg">שם איש הקשר</span>
          <input value={contactName} onChange={(e) => setContactName(e.target.value)} className={`${input} mt-1`} maxLength={200} autoComplete="off" />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <AddressList label="טלפון נייד" addLabel="+ עוד מספר" values={phones} placeholder="050-0000000" inputMode="tel" onChange={setPhones} />
          <AddressList label="מייל" addLabel="+ עוד כתובת" values={emails} placeholder="name@example.com" inputMode="email" onChange={setEmails} />
        </div>

        <fieldset>
          <legend className="text-base font-semibold text-fg">איך לשלוח?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {CHANNELS.map((channel) => {
              const can = available(channel)
              return (
                <label key={channel} className={`flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm ${can ? 'cursor-pointer bg-surface text-fg' : 'bg-bg text-muted'}`}>
                  <input type="checkbox" className="size-5" disabled={!can} checked={can && on(channel)} onChange={() => setChoice((current) => ({ ...current, [channel]: !on(channel) }))} />
                  {CHANNEL_WORD[channel]}
                  {can ? null : <span className="text-xs">({channel === 'email' ? 'אין מייל' : 'אין טלפון'})</span>}
                </label>
              )
            })}
          </div>
          {channels.includes('whatsapp') ? <p className="mt-2 text-sm text-muted">וואטסאפ ייפתח אצלכם מספר אחרי מספר, עם ההודעה מוכנה.</p> : null}
        </fieldset>

        <section aria-labelledby="ops-new-q">
          <h3 id="ops-new-q" className="text-base font-semibold text-fg">
            מה שואלים את הלקוח
          </h3>
          <p className="text-sm text-muted">אפשר לכבות שאלה או להוסיף שאלה רק לטופס הזה.</p>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
            {questions.map((q) => (
              <li key={q.id} className="flex min-h-12 items-center gap-3 px-3">
                <span className={`min-w-0 flex-1 text-sm ${q.enabled ? 'text-fg' : 'text-muted line-through'}`}>{q.label}</span>
                {added.includes(q.id) ? <span className="shrink-0 text-xs text-muted">רק לטופס הזה</span> : !q.required ? <span className="shrink-0 text-xs text-muted">לא חובה</span> : null}
                {added.includes(q.id) ? (
                  <button type="button" onClick={() => setQuestions((list) => list.filter((x) => x.id !== q.id))} aria-label={`הסרת השאלה ${q.label}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-fg">
                    ✕
                  </button>
                ) : null}
                <Switch checked={q.enabled} onChange={(enabled) => setQuestion(q.id, { enabled })} label={q.label} />
              </li>
            ))}
          </ul>
          <AddRow
            label="הוספת שאלה"
            placeholder="למשל: כתובת למשלוח"
            onAdd={(label) => {
              const id = `q_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
              setAdded((list) => [...list, id])
              setQuestions((list) => [...list, { id, type: 'text', label, required: false, enabled: true, custom: true }])
            }}
          />
        </section>

        <fieldset>
          <legend className="text-base font-semibold text-fg">תזכורות</legend>
          <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm text-fg">
            <input type="checkbox" className="size-5" checked={autoReminders} onChange={(e) => setAutoReminders(e.target.checked)} />
            להזכיר לבד אחרי יומיים ואחרי 4 ימים
          </label>
        </fieldset>
      </div>
    </Drawer>
  )
}
