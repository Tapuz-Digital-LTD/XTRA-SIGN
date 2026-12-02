'use client'

import { useState } from 'react'
import { Drawer } from '@/components/ui/Drawer'
import { STATE_LABELS, type OpsStage } from '@/lib/ops-form'
import {
  ALL_COLUMNS,
  BANNERS_FILTERS,
  COLUMN_LABELS,
  DISTRIBUTION_WINDOWS,
  type BannersFilter,
  type DistributionWindow,
  type OpsColumnKey,
  type OpsViewDefinition,
  type OpsViewFilters,
  type OpsViewSort,
} from '@/lib/ops-views'
import type { OpsView } from '@/server/ops-forms/views'
import { Switch, api, errorBox, errorText, input, primary, secondary, textLink } from './shared'

/**
 * Building a view of the operations list: which columns and in which order,
 * which forms, sorted how, and whether the team sees it. Opened on a saved
 * view its owner may change, it edits that view; otherwise saving makes a
 * new one, starting from what is on screen.
 */
type Choices = { managers: string[]; senders: string[]; events: string[]; stages: OpsStage[] }

const chip = (on: boolean) => `inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm transition ${on ? 'border-indigo-700 bg-indigo-700 font-semibold text-white' : 'border-line bg-surface text-fg hover:border-brand'}`
const toggle = <T,>(list: T[] | undefined, value: T) => (list?.includes(value) ? list.filter((v) => v !== value) : [...(list ?? []), value])

export function OpsViewEditor({ start, editing, choices, onClose, onSaved }: { start: OpsViewDefinition; editing: OpsView | null; choices: Choices; onClose: () => void; onSaved: (viewId: string | null) => void }) {
  const [name, setName] = useState(editing?.name ?? '')
  const [shared, setShared] = useState(editing?.shared ?? true)
  const [columns, setColumns] = useState<OpsColumnKey[]>(start.columns)
  const [filters, setFilters] = useState<OpsViewFilters>(start.filters)
  const [sort, setSort] = useState<OpsViewSort>(start.sort)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setFilter = <K extends keyof OpsViewFilters>(key: K, value: OpsViewFilters[K]) => setFilters((f) => ({ ...f, [key]: value }))
  const move = (index: number, by: -1 | 1) =>
    setColumns((list) => {
      const next = [...list]
      const [item] = next.splice(index, 1)
      next.splice(index + by, 0, item)
      return next
    })

  async function save(asNew: boolean) {
    if (!name.trim()) return setError('תנו לתצוגה שם, למשל "לקוחות בר".')
    if (columns.length === 0) return setError('בחרו לפחות עמודה אחת.')
    setBusy(true)
    setError(null)
    const definition: OpsViewDefinition = { columns, filters, sort }
    const result =
      editing && !asNew
        ? await api(`/api/ops-forms/views/${editing.id}`, 'PATCH', { name, shared, definition })
        : await api<{ view?: { id: string } }>('/api/ops-forms/views', 'POST', { name, shared, definition })
    setBusy(false)
    if (!result.ok) return setError(errorText(result, 'התצוגה לא נשמרה. נסו שוב.'))
    onSaved(editing && !asNew ? editing.id : ((result.data as { view?: { id: string } } | null)?.view?.id ?? null))
  }

  async function remove() {
    if (!editing) return
    setBusy(true)
    const result = await api(`/api/ops-forms/views/${editing.id}`, 'DELETE')
    setBusy(false)
    if (!result.ok) return setError(errorText(result, 'התצוגה לא נמחקה. נסו שוב.'))
    onSaved(null)
  }

  const stateChoices: { key: string; label: string }[] = [
    ...(['draft', 'sent', 'opened', 'filling', 'submitted'] as const).map((s) => ({ key: s, label: STATE_LABELS[s] })),
    ...choices.stages.map((s) => ({ key: `stage:${s.id}`, label: s.label })),
    { key: 'handled', label: STATE_LABELS.handled },
  ]
  const group = (title: string, body: React.ReactNode, hint?: string) => (
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-fg">{title}</legend>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">{body}</div>
    </fieldset>
  )
  const people = (key: 'managers' | 'senders', list: string[]) =>
    list.length === 0 ? (
      <span className="text-sm text-muted">אין עדיין</span>
    ) : (
      list.map((p) => (
        <button key={p} type="button" aria-pressed={Boolean(filters[key]?.includes(p))} onClick={() => setFilter(key, toggle(filters[key], p))} className={chip(Boolean(filters[key]?.includes(p)))}>
          {p}
        </button>
      ))
    )

  return (
    <Drawer
      open
      onClose={onClose}
      title={editing ? `עריכת התצוגה "${editing.name}"` : 'תצוגה חדשה'}
      footer={
        <div className="space-y-2">
          {error ? (
            <p role="alert" className={errorBox}>
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void save(false)} className={primary}>
              {busy ? 'שומרים…' : editing ? 'שמירת השינויים' : 'שמירת התצוגה'}
            </button>
            {editing ? (
              <button type="button" disabled={busy} onClick={() => void save(true)} className={secondary}>
                שמירה כתצוגה חדשה
              </button>
            ) : null}
            {editing ? (
              <button type="button" disabled={busy} onClick={() => void remove()} className={`${textLink} text-red-700`}>
                מחיקת התצוגה
              </button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        <label className="block text-sm">
          <span className="font-semibold text-fg">שם התצוגה</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder='למשל "לקוחות בר" או "נראות נשלחה השבוע"' className={`mt-1 ${input}`} />
        </label>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line px-3">
          <span className="text-sm">
            <span className="font-semibold text-fg">גלויה לכל הצוות</span>
            <span className="block text-xs text-muted">{shared ? 'כולם יראו אותה. רק אתם (או מנהל) יכולים לשנות אותה.' : 'רק אתם תראו אותה.'}</span>
          </span>
          <Switch checked={shared} onChange={setShared} label="גלויה לכל הצוות" />
        </div>

        <section aria-labelledby="view-cols">
          <h3 id="view-cols" className="text-sm font-semibold text-fg">
            עמודות, לפי הסדר
          </h3>
          <ol className="mt-2 divide-y divide-line rounded-lg border border-line">
            {columns.map((key, index) => (
              <li key={key} className="flex min-h-11 items-center gap-1 ps-3 text-sm">
                <span className="flex-1">{COLUMN_LABELS[key]}</span>
                <button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`${COLUMN_LABELS[key]} מוקדם יותר`} className="inline-flex size-10 items-center justify-center rounded-lg text-muted hover:bg-bg disabled:opacity-30">
                  ↑
                </button>
                <button type="button" disabled={index === columns.length - 1} onClick={() => move(index, 1)} aria-label={`${COLUMN_LABELS[key]} מאוחר יותר`} className="inline-flex size-10 items-center justify-center rounded-lg text-muted hover:bg-bg disabled:opacity-30">
                  ↓
                </button>
                <button type="button" onClick={() => setColumns((list) => list.filter((k) => k !== key))} aria-label={`הסרת העמודה ${COLUMN_LABELS[key]}`} className="inline-flex size-10 items-center justify-center rounded-lg text-muted hover:bg-bg">
                  ✕
                </button>
              </li>
            ))}
          </ol>
          {ALL_COLUMNS.some((k) => !columns.includes(k)) ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {ALL_COLUMNS.filter((k) => !columns.includes(k)).map((k) => (
                <button key={k} type="button" onClick={() => setColumns((list) => [...list, k])} className={chip(false)}>
                  + {COLUMN_LABELS[k]}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <section className="space-y-5" aria-label="מסננים">
          <p className="text-sm text-muted">מסננים: בתוך כל קבוצה, מספיק שאחד מתאים. בין הקבוצות, כולם צריכים להתאים. בלי בחירה, הכול מוצג.</p>
          {group(
            'מצב ושלב',
            stateChoices.map((s) => (
              <button key={s.key} type="button" aria-pressed={Boolean(filters.states?.includes(s.key))} onClick={() => setFilter('states', toggle(filters.states, s.key))} className={chip(Boolean(filters.states?.includes(s.key)))}>
                {s.label}
              </button>
            )),
          )}
          {group('מנהל תיק', people('managers', choices.managers))}
          {group('שלח', people('senders', choices.senders))}
          {group(
            'מועד הפצה',
            (Object.keys(DISTRIBUTION_WINDOWS) as DistributionWindow[]).map((w) => (
              <button key={w} type="button" aria-pressed={Boolean(filters.distribution?.includes(w))} onClick={() => setFilter('distribution', toggle(filters.distribution, w))} className={chip(Boolean(filters.distribution?.includes(w)))}>
                {DISTRIBUTION_WINDOWS[w]}
              </button>
            )),
          )}
          {group(
            'אירוע',
            choices.events.length === 0 ? (
              <span className="text-sm text-muted">אין עדיין</span>
            ) : (
              choices.events.map((e) => (
                <button key={e} type="button" aria-pressed={Boolean(filters.events?.includes(e))} onClick={() => setFilter('events', toggle(filters.events, e))} className={chip(Boolean(filters.events?.includes(e)))}>
                  {e}
                </button>
              ))
            ),
          )}
          {group(
            'באנרים',
            (Object.keys(BANNERS_FILTERS) as BannersFilter[]).map((b) => (
              <button key={b} type="button" aria-pressed={Boolean(filters.banners?.includes(b))} onClick={() => setFilter('banners', toggle(filters.banners, b))} className={chip(Boolean(filters.banners?.includes(b)))}>
                {BANNERS_FILTERS[b]}
              </button>
            )),
          )}
        </section>

        <fieldset>
          <legend className="text-sm font-semibold text-fg">מיון</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(
              [
                ['newest', 'החדשים קודם'],
                ['distribution', 'מועד הפצה, הקרוב קודם'],
                ['activity', 'פעילות אחרונה'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={sort === key} onClick={() => setSort(key)} className={chip(sort === key)}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </Drawer>
  )
}
