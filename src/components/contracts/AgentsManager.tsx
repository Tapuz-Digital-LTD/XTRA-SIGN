'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

type Agent = { id: string; name: string; email: string | null; mobile: string | null; crmUserId: string | null }
type Draft = { name: string; email: string; mobile: string; crmUserId: string }

const field = 'min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg outline-none focus:border-brand'
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50'
const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-line bg-surface px-4 text-sm font-medium text-fg transition hover:border-brand disabled:opacity-50'
const empty: Draft = { name: '', email: '', mobile: '', crmUserId: '' }
const draftOf = (a: Agent): Draft => ({ name: a.name, email: a.email ?? '', mobile: a.mobile ?? '', crmUserId: a.crmUserId ?? '' })

/** The agents list: the names an agent picks from on the public link, and where their notifications go. */
export function AgentsManager({ initial }: { initial: Agent[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState<string | 'new' | null>(initial.length ? null : 'new')
  const [draft, setDraft] = useState<Draft>(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const open = (target: Agent | 'new') => {
    setEditing(target === 'new' ? 'new' : target.id)
    setDraft(target === 'new' ? empty : draftOf(target))
    setError(null)
  }
  const save = async () => {
    setBusy(true)
    setError(null)
    const res = await fetch(editing === 'new' ? '/api/contracts/agents' : `/api/contracts/agents/${editing}`, {
      method: editing === 'new' ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    })
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    setBusy(false)
    if (!res.ok) return setError(body?.error?.message ?? 'השמירה נכשלה')
    setEditing(null)
    router.refresh()
  }
  const remove = async (a: Agent) => {
    if (!window.confirm(`להסיר את ${a.name} מרשימת הסוכנים? הסכמים שכבר החתים יישארו עם שמו.`)) return
    setBusy(true)
    await fetch(`/api/contracts/agents/${a.id}`, { method: 'DELETE' })
    setBusy(false)
    router.refresh()
  }

  const form = (
    <div className="rounded-[var(--radius-card)] border border-brand/40 bg-surface p-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-fg">שם מלא</span>
          <input className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-fg">נייד</span>
          <input className={field} dir="ltr" inputMode="tel" value={draft.mobile} onChange={(e) => setDraft({ ...draft, mobile: e.target.value })} placeholder="05X-XXXXXXX" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-fg">מייל</span>
          <input className={field} dir="ltr" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-fg">
            משתמש ב-Fireberry <span className="font-normal text-muted">(לא חובה)</span>
          </span>
          <input className={field} dir="ltr" value={draft.crmUserId} onChange={(e) => setDraft({ ...draft, crmUserId: e.target.value })} placeholder="מזהה המשתמש" />
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">לנייד ולמייל יישלח עדכון בכל פעם שספק חותם אצל הסוכן.</p>
      {error && <p className="mt-2 text-sm font-medium text-red-700" role="alert">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button type="button" className={primary} disabled={busy || !draft.name.trim()} onClick={save}>
          {busy ? 'שומר…' : 'שמירה'}
        </button>
        {initial.length > 0 && (
          <button type="button" className={secondary} onClick={() => setEditing(null)}>
            ביטול
          </button>
        )}
      </div>
    </div>
  )

  return (
    <div className="grid max-w-3xl gap-3">
      <p className="text-sm text-muted">הסוכנים מופיעים בקישור ההחתמה, וכל סוכן בוחר את שמו לפני שהוא ממלא עם הספק.</p>
      {initial.map((a) =>
        editing === a.id ? (
          <div key={a.id}>{form}</div>
        ) : (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface px-5 py-3">
            <div className="min-w-0">
              <div className="font-medium text-fg">{a.name}</div>
              <div className="text-xs text-muted" dir="ltr" style={{ textAlign: 'right' }}>
                {[a.mobile, a.email].filter(Boolean).join(' · ') || 'בלי פרטי קשר'}
              </div>
            </div>
            <div className="flex gap-2">
              <button type="button" className={secondary} onClick={() => open(a)}>
                עריכה
              </button>
              <button type="button" className={secondary} disabled={busy} onClick={() => remove(a)}>
                הסרה
              </button>
            </div>
          </div>
        ),
      )}
      {editing === 'new' ? (
        form
      ) : (
        <div>
          <button type="button" className={primary} onClick={() => open('new')}>
            + הוספת סוכן
          </button>
        </div>
      )}
    </div>
  )
}
