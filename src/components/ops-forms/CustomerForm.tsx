'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FILE_ACCEPT,
  MAX_FILE_BYTES,
  MAX_FILES,
  OTHER,
  fileAllowed,
  formatAnswer,
  missingAnswers,
  type BannersAnswer,
  type ChoiceAnswer,
  type OpsAnswers,
  type OpsQuestion,
  BANNER_SIZES,
  dateOf,
  hourOf,
  hoursOf,
} from '@/lib/ops-form'
import type { PublicOpsForm } from '@/server/ops-forms/ops-forms'
import { DatePicker } from './DatePicker'

type SavedFile = { id: string; fileName: string; sizeBytes: number }
type Upload = { key: string; fileName: string; error?: string }
type SaveState = 'saved' | 'saving' | 'error'

const LOCKED = 'XTRA כבר התחילה לעבוד על ההזמנה, ולכן אי אפשר לשנות כאן. לשינוי, דברו איתנו.'
const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`)

async function call(url: string, method: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  try {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    const data = ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>
    return { ok: response.ok, status: response.status, data }
  } catch {
    return { ok: false, status: 0, data: {} }
  }
}
const messageOf = (data: Record<string, unknown>, fallback: string) => (data?.error as { message?: string } | undefined)?.message || fallback

const Check = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
)

export function CustomerForm({ token, initial, preview = false }: { token: string; initial: PublicOpsForm; /** Staff looking at the customer's page: nothing is saved, nothing counts as the customer's. */ preview?: boolean }) {
  const api = `/api/public/ops-forms/${token}`
  const questions = initial.questions
  const [answers, setAnswers] = useState<OpsAnswers>(initial.answers ?? {})
  const [files, setFiles] = useState<SavedFile[]>(initial.files ?? [])
  const [uploads, setUploads] = useState<Upload[]>([])
  const [save, setSave] = useState<SaveState>('saved')
  const [submitted, setSubmitted] = useState(Boolean(initial.submittedAt))
  const [unsent, setUnsent] = useState(initial.unsentChanges)
  const [view, setView] = useState<'form' | 'done'>(initial.submittedAt && !initial.unsentChanges ? 'done' : 'form')
  const [locked, setLocked] = useState(initial.locked)
  const [showMissing, setShowMissing] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [over, setOver] = useState(false)

  // ── autosave: only what changed, merged on the server per question ──
  const pending = useRef<Record<string, unknown>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const submittedRef = useRef(submitted)
  useEffect(() => {
    submittedRef.current = submitted
  }, [submitted])

  const retry = useRef<() => Promise<boolean>>(async () => true)
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (inFlight.current) await inFlight.current
    if (Object.keys(pending.current).length === 0) return true
    const batch = pending.current
    pending.current = {}
    const run = (async () => {
      const result = await call(api, 'PATCH', { answers: batch })
      if (result.ok) {
        if (submittedRef.current) setUnsent(true)
        if (Object.keys(pending.current).length === 0) setSave('saved')
        return true
      }
      if (result.status === 409) {
        setLocked(true)
        return false
      }
      // Nothing typed is lost: the batch goes back under whatever came after it, and is tried again.
      pending.current = { ...batch, ...pending.current }
      setSave('error')
      timer.current = setTimeout(() => void retry.current(), 4000)
      return false
    })()
    inFlight.current = run
    const ok = await run
    inFlight.current = null
    return ok
  }, [api])

  useEffect(() => {
    retry.current = flush
  }, [flush])

  const change = (id: string, value: unknown) => {
    setAnswers((current) => ({ ...current, [id]: value }))
    if (preview) return
    pending.current[id] = value === undefined || value === '' ? null : value
    setSave('saving')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), 700)
  }

  useEffect(() => {
    // Counted here, in a person's browser — a link scanner fetches the page and never runs this. A staff preview is not the customer.
    if (!preview) void call(`${api}/opened`, 'POST')
    // Closing the tab mid-word: `keepalive` lets this last save outlive the page.
    const leave = () => {
      if (Object.keys(pending.current).length === 0) return
      const answers = pending.current
      pending.current = {}
      void fetch(api, { method: 'PATCH', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) }).catch(() => undefined)
    }
    window.addEventListener('pagehide', leave)
    return () => window.removeEventListener('pagehide', leave)
  }, [api, flush, preview])

  const missing = missingAnswers(questions, answers)
  const firstName = initial.customerName ?? initial.contactName

  // ── files ──
  const picker = useRef<HTMLInputElement>(null)
  const addFiles = async (list: FileList | File[]) => {
    if (preview) return
    let room = MAX_FILES - files.length - uploads.filter((u) => !u.error).length
    for (const file of Array.from(list)) {
      const key = crypto.randomUUID()
      const fail = (error: string) => setUploads((current) => [...current.filter((u) => u.key !== key), { key, fileName: file.name, error }])
      if (room <= 0) { fail(`אפשר לצרף עד ${MAX_FILES} קבצים.`); continue }
      if (!fileAllowed(file.name)) { fail('סוג הקובץ הזה לא נתמך.'); continue }
      if (file.size > MAX_FILE_BYTES) { fail('הקובץ גדול מ-25MB.'); continue }
      room--
      setUploads((current) => [...current, { key, fileName: file.name }])
      const meta = { fileName: file.name, sizeBytes: file.size, contentType: file.type || 'application/octet-stream' }
      const presigned = await call(`${api}/files`, 'POST', { step: 'presign', ...meta })
      if (!presigned.ok) {
        if (presigned.status === 409) setLocked(true)
        fail(messageOf(presigned.data, 'ההעלאה לא הצליחה. נסו שוב.'))
        continue
      }
      const url = String(presigned.data.url ?? '')
      const contentType = String(presigned.data.contentType ?? meta.contentType)
      const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': contentType, ...(url.startsWith('/api/dev-blob/') ? { 'x-ops-form-token': token } : {}) }, body: file }).catch(() => null)
      if (!put?.ok) { fail('ההעלאה לא הצליחה. בדקו את החיבור ונסו שוב.'); continue }
      const adopted = await call(`${api}/files`, 'POST', { step: 'adopt', key: presigned.data.key, ...meta, contentType })
      const saved = adopted.data.file as SavedFile | undefined
      if (!adopted.ok || !saved) { fail(messageOf(adopted.data, 'ההעלאה לא הצליחה. נסו שוב.')); continue }
      setUploads((current) => current.filter((u) => u.key !== key))
      setFiles((current) => [...current, saved])
      if (submittedRef.current) setUnsent(true)
    }
  }
  const removeFile = async (id: string) => {
    const result = await call(`${api}/files/${id}`, 'DELETE')
    if (result.status === 409) return setLocked(true)
    if (result.ok || result.status === 404) {
      setFiles((current) => current.filter((f) => f.id !== id))
      if (submittedRef.current) setUnsent(true)
    }
  }

  // ── send ──
  const send = async () => {
    setSendError(null)
    if (preview) return setSendError('זו תצוגה של עובד, ולכן שום דבר לא נשלח.')
    if (missing.length) {
      setShowMissing(true)
      document.getElementById(`xo-q-${missing[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setSending(true)
    const stored = await flush()
    if (!stored) {
      setSending(false)
      setSendError('לא הצלחנו לשמור. בדקו את החיבור לאינטרנט ונסו שוב.')
      return
    }
    const result = await call(`${api}/submit`, 'POST')
    setSending(false)
    if (result.ok) {
      setSubmitted(true)
      setUnsent(false)
      setView('done')
      window.scrollTo(0, 0)
    } else if (result.status === 409) setLocked(true)
    else if (result.status === 422) setShowMissing(true)
    else setSendError(messageOf(result.data, 'השליחה לא הצליחה. נסו שוב.'))
  }

  const header = (
    <div className="xo-top">
      {/* eslint-disable-next-line @next/next/no-img-element -- a 30px logo; the image optimizer adds nothing here */}
      <img src="/xtra-logo.png" alt="XTRA" width={124} height={30} />
      {initial.supportPhone ? <a href={`tel:${initial.supportPhone.replace(/[^\d+]/g, '')}`}>צריכים עזרה? <span dir="ltr">{initial.supportPhone}</span></a> : null}
    </div>
  )
  const order = initial.orderNumber ? (
    <div className="xo-order">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </svg>
      הזמנה מספר {initial.orderNumber}
    </div>
  ) : null

  // ── locked: what was filled, to read ──
  if (locked) {
    return (
      <main className="xo">
        {header}
        <div className="xo-hello">
          <h1>ההזמנה כבר בעבודה</h1>
          <p className="xo-sub">{LOCKED}</p>
          {order}
        </div>
        <div className="xo-sheet xo-read">
          <dl>
            {questions.filter((q) => q.type !== 'files').map((q) => (
              <div key={q.id}>
                <dt>{q.label}</dt>
                <dd>{formatAnswer(q, answers[q.id]) || 'לא מולא'}</dd>
              </div>
            ))}
            <div>
              <dt>קבצים</dt>
              <dd dir="auto">{files.length ? files.map((f) => f.fileName).join('\n') : 'לא צורפו'}</dd>
            </div>
          </dl>
        </div>
      </main>
    )
  }

  if (view === 'done') {
    return (
      <main className="xo">
        {header}
        <div className="xo-done" role="status">
          <div className="xo-mark"><Check /></div>
          <h1>קיבלנו, תודה!</h1>
          <p>
            הפרטים{initial.orderNumber ? ` של הזמנה ${initial.orderNumber}` : ''} הגיעו לצוות התפעול של XTRA. אם תרצו לתקן משהו או להוסיף קובץ, הקישור הזה נשאר פתוח עד שנתחיל לעבוד על ההזמנה.
          </p>
          <button type="button" className="xo-ghost" onClick={() => setView('form')}>חזרה לפרטים</button>
        </div>
      </main>
    )
  }

  const err = (id: string) => (showMissing && missing.includes(id) ? <p className="xo-err" id={`xo-e-${id}`}>נשאר למלא כאן</p> : null)
  const bad = (id: string) => showMissing && missing.includes(id)
  const optional = (q: OpsQuestion) => (q.required ? null : <span className="xo-opt">לא חובה</span>)

  const question = (q: OpsQuestion) => {
    const id = `xo-f-${q.id}`
    if (q.type === 'choice') {
      const a = (answers[q.id] ?? {}) as Partial<ChoiceAnswer>
      const options = [...(q.options ?? []), ...(q.allowOther ? [OTHER] : [])]
      return (
        <fieldset className="xo-q" key={q.id} id={`xo-q-${q.id}`}>
          <legend>{q.label}{optional(q)}</legend>
          {q.help ? <p className="xo-help">{q.help}</p> : null}
          <div className="xo-chips">
            {options.map((option) => (
              <label key={option}>
                <input type="radio" name={id} checked={a.value === option} onChange={() => change(q.id, { value: option, ...(option === OTHER && a.other ? { other: a.other } : {}) })} />
                <span>{option}</span>
              </label>
            ))}
          </div>
          {a.value === OTHER ? (
            <div className="xo-reveal">
              <label className="xo-t2" htmlFor={`${id}-other`}>איזה אירוע?</label>
              <input className="xo-in" id={`${id}-other`} type="text" maxLength={200} value={a.other ?? ''} onChange={(e) => change(q.id, { value: OTHER, other: e.target.value })} />
            </div>
          ) : null}
          {err(q.id)}
        </fieldset>
      )
    }
    if (q.type === 'banners') {
      const a = (answers[q.id] ?? {}) as Partial<BannersAnswer>
      return (
        <fieldset className="xo-q" key={q.id} id={`xo-q-${q.id}`}>
          <legend>{q.label}</legend>
          {q.help ? <p className="xo-help">{q.help}</p> : null}
          <div className="xo-chips xo-two">
            <label><input type="radio" name={id} checked={a.needed === 'yes'} onChange={() => change(q.id, { needed: 'yes', ...(a.maker ? { maker: a.maker } : {}) })} /><span>כן</span></label>
            <label><input type="radio" name={id} checked={a.needed === 'no'} onChange={() => change(q.id, { needed: 'no' })} /><span>לא צריך</span></label>
          </div>
          {a.needed === 'yes' ? (
            <div className="xo-reveal" role="radiogroup" aria-labelledby={`${id}-maker-label`}>
              <span className="xo-t2" id={`${id}-maker-label`}>מי מכין את הבאנרים?</span>
              <div className="xo-chips xo-two">
                <label><input type="radio" name={`${id}-maker`} checked={a.maker === 'xtra'} onChange={() => change(q.id, { needed: 'yes', maker: 'xtra' })} /><span>XTRA מכינה</span></label>
                <label><input type="radio" name={`${id}-maker`} checked={a.maker === 'customer'} onChange={() => change(q.id, { needed: 'yes', maker: 'customer' })} /><span>אנחנו מכינים</span></label>
              </div>
              {a.maker === 'xtra' ? <p className="xo-note">מעולה. צרפו למטה את הלוגו שלכם, ונשלח לכם את הבאנרים לאישור.</p> : null}
              {a.maker === 'customer' ? (
                <div className="xo-note">
                  <p className="xo-sizes-title">מעולה. אלה המידות, בפיקסלים (רוחב × גובה):</p>
                  <ul className="xo-sizes">
                    {BANNER_SIZES.map((size) => (
                      <li key={size.label}>
                        <span>{size.label}</span>
                        <bdi dir="ltr">
                          {size.width} × {size.height}
                        </bdi>
                      </li>
                    ))}
                  </ul>
                  <p>צרפו את הבאנרים למטה, בקבצים.</p>
                </div>
              ) : null}
            </div>
          ) : null}
          {err(q.id)}
        </fieldset>
      )
    }
    if (q.type === 'files') {
      return (
        <div className="xo-q" key={q.id} id={`xo-q-${q.id}`}>
          <label className="xo-label" htmlFor={id}>{q.label}{optional(q)}</label>
          {q.help ? <p className="xo-help">{q.help}</p> : null}
          <input ref={picker} id={id} type="file" multiple accept={FILE_ACCEPT} hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = '' }} />
          <button
            type="button"
            className={`xo-drop${over ? ' xo-over' : ''}`}
            onClick={() => picker.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true) }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); void addFiles(e.dataTransfer.files) }}
          >
            <b>בחירת קבצים</b>
            <small>או גררו אותם לכאן. עד 25MB לקובץ</small>
          </button>
          {files.length + uploads.length > 0 ? (
            <ul className="xo-files" aria-live="polite">
              {files.map((f) => (
                <li key={f.id}>
                  <Check />
                  <div className="xo-name"><span>{f.fileName}</span><small>{size(f.sizeBytes)}</small></div>
                  <button type="button" onClick={() => void removeFile(f.id)} aria-label={`הסרת ${f.fileName}`}>הסרה</button>
                </li>
              ))}
              {uploads.map((u) => (
                <li key={u.key} className={u.error ? 'xo-bad' : undefined}>
                  {u.error ? null : <span className="xo-spin" aria-hidden="true" />}
                  <div className="xo-name"><span>{u.fileName}</span><small>{u.error ?? 'מעלה…'}</small></div>
                  {u.error ? <button type="button" onClick={() => setUploads((current) => current.filter((x) => x.key !== u.key))} aria-label={`סגירת ההודעה על ${u.fileName}`}>סגירה</button> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )
    }
    const value = q.type === 'date' ? (dateOf(answers[q.id]) ?? '') : typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''
    const hour = hourOf(answers[q.id])
    // A date that also asks for the hour keeps both halves together in one answer.
    const setDate = (date: string) => change(q.id, q.hours ? { ...(date ? { date } : {}), ...(hour ? { hour } : {}) } : date)
    const setHour = (next: string) => change(q.id, { ...(value ? { date: value } : {}), hour: next })
    return (
      <div className="xo-q" key={q.id} id={`xo-q-${q.id}`}>
        <label className="xo-label" htmlFor={id}>{q.label}{optional(q)}</label>
        {q.help ? <p className="xo-help" id={`${id}-help`}>{q.help}</p> : null}
        {q.type === 'date' ? (
          <>
            <DatePicker id={id} value={value} onChange={setDate} invalid={bad(q.id)} describedBy={q.help ? `${id}-help` : undefined} />
            {q.hours ? (
              <div className="xo-hours" role="radiogroup" aria-labelledby={`${id}-hour-label`}>
                <span className="xo-t2" id={`${id}-hour-label`}>באיזו שעה?</span>
                <div className="xo-chips">
                  {hoursOf(q).map((h) => (
                    <label key={h}>
                      <input type="radio" name={`${id}-hour`} checked={hour === h} onChange={() => setHour(h)} />
                      <span dir="ltr">{h}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : q.type === 'textarea' ? (
          <>
            <textarea className="xo-in" id={id} value={value} maxLength={q.maxLength ?? 2000} aria-invalid={bad(q.id) || undefined} aria-describedby={q.help ? `${id}-help` : undefined} onChange={(e) => change(q.id, e.target.value)} style={q.required ? undefined : { minHeight: 96 }} />
            {q.maxLength ? <div className="xo-count">{value.length} מתוך {q.maxLength} תווים</div> : null}
          </>
        ) : (
          <input className="xo-in" id={id} type="text" value={value} maxLength={q.maxLength ?? 200} aria-invalid={bad(q.id) || undefined} aria-describedby={q.help ? `${id}-help` : undefined} onChange={(e) => change(q.id, e.target.value)} />
        )}
        {err(q.id)}
      </div>
    )
  }

  const busy = uploads.some((u) => !u.error)
  const barTitle = submitted ? (unsent ? 'יש שינויים שעוד לא נשלחו' : 'הפרטים אצלנו') : missing.length === 0 ? 'הכול מוכן' : missing.length === 1 ? 'נשאר פרט אחד' : `נשארו ${missing.length} פרטים`
  const barNote = sendError ?? (save === 'error' ? 'לא נשמר, מנסה שוב…' : save === 'saving' ? 'שומר…' : submitted && !unsent ? 'אפשר לתקן כאן ולשלוח שוב' : 'נשמר אוטומטית')

  return (
    <main className="xo">
      {header}
      <div className="xo-hello">
        {firstName ? <p>שלום {firstName},</p> : null}
        <h1>כמה פרטים, ואנחנו יוצאים לדרך</h1>
        <p className="xo-sub">כדי שנכין את ההזמנה שלכם בדיוק כמו שאתם רוצים. מה שתמלאו נשמר לבד, ואפשר לחזור לקישור הזה מתי שנוח.</p>
        {order}
      </div>
      {preview ? (
        <div className="xo-notice" role="status">
          <b>תצוגה של עובד.</b> כך הלקוח רואה את הטופס. מה שתקלידו כאן לא נשמר, לא נשלח ולא נספר כפתיחה של הלקוח.
        </div>
      ) : null}
      {submitted ? (
        <div className="xo-notice" role="status">
          <b>הפרטים כבר נשלחו ל־XTRA.</b>
          אפשר לתקן או להוסיף קובץ, ואז ללחוץ על &quot;שליחת העדכון&quot; למטה.
        </div>
      ) : null}
      <form className="xo-sheet" noValidate onSubmit={(e) => { e.preventDefault(); void send() }}>
        {questions.map(question)}
      </form>
      <div className="xo-bar">
        <div>
          <div className="xo-bar-text" aria-live="polite">
            <b>{barTitle}</b>
            <small className={sendError || save === 'error' ? 'xo-bad' : undefined}>{barNote}</small>
          </div>
          <button type="button" className="xo-send" onClick={() => void send()} disabled={sending || busy || (submitted && !unsent)}>
            {sending ? 'שולח…' : submitted ? 'שליחת העדכון' : 'שליחה ל־XTRA'}
          </button>
        </div>
      </div>
    </main>
  )
}
