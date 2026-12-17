'use client'

import { useState } from 'react'

const field = 'min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg outline-none focus:border-brand'
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50'

/** The address the "send to the office" button offers first. Any address can still be typed there. */
export function OfficeSettings({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial)
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; error?: string }>({})
  const save = async () => {
    setState({ busy: true })
    const res = await fetch('/api/contracts/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ officeEmail: value }) })
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
    setState(res.ok ? { ok: true } : { error: body?.error?.message ?? 'השמירה נכשלה' })
  }
  return (
    <div className="max-w-xl rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <label className="text-sm">
        <span className="mb-1 block font-medium text-fg">מייל המשרד</span>
        <input className={field} dir="ltr" type="email" value={value} onChange={(e) => { setValue(e.target.value); setState({}) }} />
      </label>
      <p className="mt-2 text-xs text-muted">הכתובת שמופיעה מראש בכפתור &quot;שליחה למשרד&quot; אחרי חתימה. אפשר תמיד להקליד שם כתובת אחרת.</p>
      {state.error && <p className="mt-2 text-sm font-medium text-red-700" role="alert">{state.error}</p>}
      <div className="mt-4 flex items-center gap-3">
        <button type="button" className={primary} disabled={state.busy || !value.trim()} onClick={save}>
          {state.busy ? 'שומר…' : 'שמירה'}
        </button>
        {state.ok && <span className="text-sm text-green-700">נשמר</span>}
      </div>
    </div>
  )
}
