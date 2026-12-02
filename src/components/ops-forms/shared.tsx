'use client'

import { useState } from 'react'
import { STATE_LABELS, type OpsFormState } from '@/lib/ops-form'
import { describeActivity } from '@/lib/relative-time'

/** What the staff screens of the operations form share: the words, the looks, and the one way they talk to the server. */

export type Channel = 'sms' | 'email' | 'whatsapp'
export const CHANNEL_WORD: Record<Channel, string> = { sms: 'SMS', email: 'מייל', whatsapp: 'וואטסאפ' }
export const MAX_ADDRESSES = 5

export const input = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-fg outline-none focus:border-brand'
export const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50'
export const secondary = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-line bg-surface px-4 text-sm font-medium text-fg transition hover:border-brand disabled:opacity-50'
export const textLink = 'inline-flex min-h-11 items-center px-1 text-sm font-semibold text-brand underline-offset-4 hover:underline disabled:opacity-50'
export const errorBox = 'rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800'

export type ApiResult<T> = { ok: boolean; status: number; data: (T & { error?: { message?: string } }) | null }

/** JSON in, JSON out. Never throws: a dropped connection comes back as `ok: false` with no data. */
export async function api<T>(url: string, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET', body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
    const data = (await response.json().catch(() => null)) as ApiResult<T>['data']
    return { ok: response.ok, status: response.status, data }
  } catch {
    return { ok: false, status: 0, data: null }
  }
}

/** The server's own words when it gave any; ours when the request never arrived. */
export const errorText = (result: ApiResult<unknown>, fallback: string) => result.data?.error?.message ?? (result.status === 0 ? 'אין חיבור לשרת. בדקו את האינטרנט ונסו שוב.' : fallback)

const dateTime = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })
/** Wrapped in a left-to-right isolate, so "3.12.2026, 15:26" keeps its order inside a Hebrew line. */
export const formatWhen = (iso: string) => `⁦${dateTime.format(new Date(iso))}⁩`
export const relative = (iso: string) => describeActivity(new Date(iso), null, new Date())

/** The state as a word and a shape; the colour only repeats them. */
const STATE_LOOK: Record<OpsFormState, { cls: string; icon: string }> = {
  draft: { cls: 'bg-slate-100 text-slate-700', icon: '○' },
  sent: { cls: 'bg-slate-100 text-slate-700', icon: '○' },
  opened: { cls: 'bg-blue-100 text-blue-800', icon: '◐' },
  filling: { cls: 'bg-amber-100 text-amber-800', icon: '◐' },
  submitted: { cls: 'bg-green-100 text-green-800', icon: '✓' },
  handled: { cls: 'border border-line bg-surface text-muted', icon: '✓' },
}

/** `stage`: the team's own stage, shown instead of "הושלם" while the work is under way. */
export function StateChip({ state, when, stage }: { state: OpsFormState; when?: string; stage?: string | null }) {
  const inStage = Boolean(stage) && state !== 'handled'
  const look = inStage ? { cls: 'bg-indigo-100 text-indigo-800', icon: '◑' } : (STATE_LOOK[state] ?? STATE_LOOK.draft)
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${look.cls}`}>
      <span aria-hidden="true">{look.icon}</span>
      {inStage ? stage : (STATE_LABELS[state] ?? state)}
      {when ? <span suppressHydrationWarning>{when}</span> : null}
    </span>
  )
}

/** An on/off switch: a real button, so Space and Enter work, with a 44px target around the small track. */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center disabled:opacity-50">
      <span className={`relative h-6 w-11 rounded-full transition-colors motion-reduce:transition-none ${checked ? 'bg-brand' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all motion-reduce:transition-none ${checked ? 'start-[22px]' : 'start-0.5'}`} />
      </span>
    </button>
  )
}

/** A short list of addresses of one kind: one field per line, ✕ to drop a line, "+ עוד" for the next — up to five. (The behaviour of InviteDialog's list.) */
export function AddressList({ label, addLabel, values, placeholder, inputMode, onChange }: { label: string; addLabel: string; values: string[]; placeholder: string; inputMode: 'tel' | 'email'; onChange: (values: string[]) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="block text-sm font-medium text-fg">{label}</legend>
      <div className="mt-1 space-y-2">
        {values.map((value, index) => (
          <div key={index} className="flex items-center gap-2">
            <input value={value} onChange={(e) => onChange(values.map((v, i) => (i === index ? e.target.value : v)))} className={input} inputMode={inputMode} type={inputMode} dir="ltr" placeholder={placeholder} autoComplete="off" aria-label={`${label} ${index + 1}`} />
            {values.length > 1 ? (
              <button type="button" onClick={() => onChange(values.filter((_, i) => i !== index))} aria-label={`הסרת ${label} ${index + 1}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-fg">
                ✕
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {values.length < MAX_ADDRESSES ? (
        <button type="button" onClick={() => onChange([...values, ''])} className={textLink}>
          {addLabel}
        </button>
      ) : null}
    </fieldset>
  )
}

/** One field and an "add" button; Enter adds too. The field keeps its own text. */
export function AddRow({ label, placeholder, onAdd, dir, buttonLabel = 'הוספה', addOnBlur }: { label: string; placeholder?: string; onAdd: (value: string) => void; dir?: 'ltr'; buttonLabel?: string; /** Leaving the field adds what was typed, so pressing "save" straight after typing does not lose it. */ addOnBlur?: boolean }) {
  const [value, setValue] = useState('')
  const add = () => {
    const v = value.trim()
    if (!v) return
    onAdd(v)
    setValue('')
  }
  return (
    <label className="mt-2 block text-sm">
      <span className="font-medium text-fg">{label}</span>
      <span className="mt-1 flex gap-2">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={addOnBlur ? add : undefined}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            add()
          }}
          className={input}
          placeholder={placeholder}
          dir={dir}
          maxLength={200}
          autoComplete="off"
        />
        <button type="button" onClick={add} className={`${secondary} shrink-0`}>
          {buttonLabel}
        </button>
      </span>
    </label>
  )
}
