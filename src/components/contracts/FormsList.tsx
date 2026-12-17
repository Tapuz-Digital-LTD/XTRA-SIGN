'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { api, errorBox, errorText, input, primary, secondary } from '@/components/ops-forms/shared'
import { CopyButton } from '@/components/ui/CopyButton'
import type { FormSummary } from '@/server/contracts/contracts'
import type { EditableForm } from '@/server/contracts/forms'

const chip = 'inline-flex min-h-7 items-center rounded-full px-2.5 text-xs font-semibold'

/** The agreement types: each one's link for agents, and, for an administrator, editing, copying and archiving. */
export function FormsList({ forms, canEdit }: { forms: FormSummary[]; canEdit: boolean }) {
  const router = useRouter()
  const [adding, setAdding] = useState<{ fromId: string | null; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const create = async () => {
    if (!adding) return
    if (!adding.name.trim()) return setFailure('תנו להסכם שם.')
    setBusy(true)
    setFailure(null)
    const result = await api<{ form: EditableForm }>('/api/contracts/forms', 'POST', { name: adding.name, fromId: adding.fromId ?? undefined })
    if (result.ok && result.data?.form) return router.push(`/contracts/forms/${result.data.form.id}`)
    setFailure(errorText(result, 'ההסכם לא נוצר. נסו שוב.'))
    setBusy(false)
  }

  const archive = async (form: FormSummary) => {
    const warning = form.published ? `להעביר את "${form.name}" לארכיון? הקישור שלו יפסיק להיפתח. הסכמים שכבר נחתמו נשארים.` : `למחוק את הטיוטה "${form.name}"?`
    if (!window.confirm(warning)) return
    setBusy(true)
    setFailure(null)
    const result = await api(`/api/contracts/forms/${form.id}`, 'POST', { action: 'archive' })
    if (result.ok) router.refresh()
    else setFailure(errorText(result, 'הפעולה לא הצליחה. נסו שוב.'))
    setBusy(false)
  }

  return (
    <div className="grid gap-4">
      {canEdit ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">כל סוג הסכם הוא טופס עם קישור משלו. עורכים אותו כאן, בלי מפתח.</p>
          <button type="button" className={primary} onClick={() => setAdding({ fromId: null, name: '' })} disabled={busy}>
            + הסכם חדש
          </button>
        </div>
      ) : null}

      {adding ? (
        <form
          className="rounded-[var(--radius-card)] border border-brand bg-surface p-5"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <h2 className="text-base font-semibold text-fg">{adding.fromId ? `העתק של "${forms.find((f) => f.id === adding.fromId)?.name ?? ''}"` : 'הסכם חדש'}</h2>
          <p className="mt-1 text-sm text-muted">{adding.fromId ? 'ההעתק מתחיל עם אותם שדות ואותו נוסח, ואפשר לשנות בו הכול.' : 'מתחילים מטופס קצר עם פרטי עסק ונוסח בסיסי, ובונים ממנו.'} ההסכם לא פעיל עד שמפרסמים אותו.</p>
          <label className="mt-3 block text-sm">
            <span className="mb-1 block font-medium text-fg">שם ההסכם</span>
            <input className={input} value={adding.name} maxLength={80} autoFocus placeholder="לדוגמה: הסכם שיתוף פעולה" onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={busy}>
              {busy ? 'יוצר…' : 'יצירה ומעבר לעריכה'}
            </button>
            <button type="button" className={secondary} disabled={busy} onClick={() => (setAdding(null), setFailure(null))}>
              ביטול
            </button>
          </div>
        </form>
      ) : null}

      {failure ? (
        <p role="alert" className={errorBox}>
          {failure}
        </p>
      ) : null}

      {forms.map((f) => (
        <div key={f.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-fg">{f.name}</h2>
              {!f.published ? <span className={`${chip} bg-amber-50 text-amber-800`}>טיוטה, עוד לא פעיל</span> : <span className={`${chip} bg-emerald-50 text-emerald-800`}>פעיל</span>}
              {f.published && f.hasDraft ? <span className={`${chip} bg-amber-50 text-amber-800`}>יש שינויים שלא פורסמו</span> : null}
            </div>
            <span className="text-xs text-muted">
              נוסח {f.version} · {f.signedCount} חתומים
            </span>
          </div>
          {f.published ? (
            <>
              <p className="mt-1 text-sm text-muted">קישור אחד לכל הסוכנים: פותחים, ממלאים עם הלקוח וחותמים.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <code className="min-h-11 flex-1 truncate rounded-lg border border-line bg-bg px-3 py-3 text-xs" dir="ltr">
                  {f.link}
                </code>
                <CopyButton text={f.link} label="העתקת הקישור" />
                <a href={f.link} target="_blank" rel="noreferrer" className={secondary}>
                  פתיחה
                </a>
              </div>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted">הקישור להחתמה יופיע כאן אחרי הפרסום.</p>
          )}
          {canEdit ? (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
              <Link href={`/contracts/forms/${f.id}`} className={f.published ? secondary : primary}>
                עריכה
              </Link>
              <button type="button" className={secondary} disabled={busy} onClick={() => (setAdding({ fromId: f.id, name: `${f.name} (העתק)` }), window.scrollTo({ top: 0, behavior: 'smooth' }))}>
                שכפול
              </button>
              <button type="button" className={secondary} disabled={busy} onClick={() => archive(f)}>
                {f.published ? 'העברה לארכיון' : 'מחיקת הטיוטה'}
              </button>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}
