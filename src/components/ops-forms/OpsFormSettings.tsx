'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { OpsQuestion } from '@/lib/ops-form'
import type { OpsFormConfig } from '@/server/ops-forms/ops-forms'
import { AddRow, Switch, api, errorText, input, primary } from './shared'

/**
 * The defaults of the operations form: who is mailed when a customer
 * finishes, and what a new form asks. A form that was already sent keeps
 * its own copy of the questions.
 */
const removeButton = 'inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-fg'

export function OpsFormSettings({ config }: { config: OpsFormConfig }) {
  const router = useRouter()
  const [recipients, setRecipients] = useState<string[]>(config?.recipients ?? [])
  const [questions, setQuestions] = useState<OpsQuestion[]>(config?.questions ?? [])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const edit = (id: string, patch: Partial<OpsQuestion>) => {
    setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...patch } : q)))
    setMessage(null)
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    // The server refuses this too, but in words about the wording of a question.
    if (questions.some((q) => q.type === 'choice' && (q.options ?? []).length === 0)) return setMessage({ tone: 'error', text: 'לשאלת בחירה צריכה להיות לפחות אפשרות אחת.' })
    setBusy(true)
    setMessage(null)
    const result = await api<Partial<OpsFormConfig>>('/api/ops-forms/settings', 'PUT', { questions, recipients })
    setBusy(false)
    if (!result.ok) return setMessage({ tone: 'error', text: errorText(result, 'השמירה נכשלה. נסו שוב.') })
    // What the server kept is what the form now shows (trimmed, de-duplicated, with its own ids).
    setQuestions(result.data?.questions ?? questions)
    setRecipients(result.data?.recipients ?? recipients)
    setMessage({ tone: 'ok', text: 'נשמר' })
    router.refresh()
  }

  return (
    <form onSubmit={save} className="flex max-w-2xl flex-col gap-8">
      <section aria-labelledby="ops-set-mail">
        <h2 id="ops-set-mail" className="text-base font-semibold text-fg">
          מי מקבל מייל כשלקוח מסיים
        </h2>
        <p className="text-sm text-muted">בנוסף, תמיד מקבלים העובד ששלח את הטופס ומנהל התיק (הבעלים של הצעת המחיר ב-Fireberry, כשהטופס נשלח מהצעת מחיר).</p>
        {recipients.length === 0 ? (
          <p className="mt-2 text-sm text-muted">עוד לא הוספתם כתובות. כרגע רק העובד ששלח מקבל.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
            {recipients.map((address) => (
              <li key={address} className="flex min-h-12 items-center justify-between gap-3 ps-3">
                <span dir="ltr" className="min-w-0 break-all text-sm text-fg">
                  {address}
                </span>
                <button type="button" onClick={() => setRecipients((list) => list.filter((r) => r !== address))} aria-label={`הסרת ${address}`} className={removeButton}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <AddRow
          label="כתובת מייל נוספת"
          placeholder="office@example.com"
          dir="ltr"
          addOnBlur
          onAdd={(address) => {
            setRecipients((list) => (list.includes(address.toLowerCase()) ? list : [...list, address.toLowerCase()]))
            setMessage(null)
          }}
        />
      </section>

      <section aria-labelledby="ops-set-q">
        <h2 id="ops-set-q" className="text-base font-semibold text-fg">
          שאלות ברירת המחדל
        </h2>
        <p className="text-sm text-muted">מה שכל טופס חדש שואל. בזמן השליחה אפשר עדיין לכבות שאלה או להוסיף אחת לטופס מסוים.</p>
        <ul className="mt-3 space-y-3">
          {questions.map((q) => (
            <li key={q.id} className="rounded-lg border border-line p-3">
              <div className="flex items-end gap-2">
                <label className="block min-w-0 flex-1 text-sm">
                  <span className="font-medium text-fg">נוסח השאלה</span>
                  <input value={q.label} onChange={(e) => edit(q.id, { label: e.target.value })} className={`${input} mt-1`} maxLength={200} />
                </label>
                {q.custom ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuestions((list) => list.filter((x) => x.id !== q.id))
                      setMessage(null)
                    }}
                    aria-label={`הסרת השאלה ${q.label}`}
                    className={removeButton}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-6">
                {q.type === 'files' ? null : (
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-fg">
                    <input type="checkbox" className="size-5" checked={q.required} onChange={(e) => edit(q.id, { required: e.target.checked })} />
                    חובה
                  </label>
                )}
                <span className="flex items-center gap-1 text-sm text-fg">
                  <span aria-hidden="true">{q.enabled ? 'מופיעה בטופס' : 'כבויה'}</span>
                  <Switch checked={q.enabled} onChange={(enabled) => edit(q.id, { enabled })} label={`השאלה "${q.label}" מופיעה בטופס`} />
                </span>
              </div>
              {q.type === 'choice' ? (
                <fieldset className="mt-1">
                  <legend className="text-sm font-medium text-fg">האפשרויות לבחירה</legend>
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {(q.options ?? []).map((option) => (
                      <li key={option} className="inline-flex items-center rounded-full border border-line bg-bg ps-3 text-sm text-fg">
                        {option}
                        <button type="button" onClick={() => edit(q.id, { options: (q.options ?? []).filter((o) => o !== option) })} aria-label={`הסרת האפשרות ${option}`} className="inline-flex size-11 items-center justify-center rounded-full text-muted hover:text-fg">
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                  <AddRow label="אפשרות חדשה" onAdd={(option) => edit(q.id, { options: (q.options ?? []).includes(option) ? q.options : [...(q.options ?? []), option] })} />
                  {q.allowOther ? <p className="mt-1 text-sm text-muted">האפשרות &quot;אחר&quot; מתווספת לבד בסוף הרשימה, עם מקום לכתוב. אין צורך להוסיף אותה.</p> : null}
                </fieldset>
              ) : null}
            </li>
          ))}
        </ul>
        <AddRow
          label="הוספת שאלה (תשובה בטקסט קצר)"
          placeholder="למשל: כתובת למשלוח"
          onAdd={(label) => {
            setQuestions((list) => [...list, { id: `q_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`, type: 'text', label, required: false, enabled: true, custom: true }])
            setMessage(null)
          }}
        />
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={primary}>
          {busy ? 'שומרים…' : 'שמירה'}
        </button>
        {message ? (
          <p role={message.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${message.tone === 'error' ? 'text-red-800' : 'text-green-800'}`}>
            {message.tone === 'ok' ? '✓ ' : ''}
            {message.text}
          </p>
        ) : null}
      </div>
    </form>
  )
}
