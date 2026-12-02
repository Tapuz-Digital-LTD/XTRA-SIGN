'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useDeferredValue, useState } from 'react'
import { FILTER_LABELS, type OpsFilter } from '@/lib/ops-form'
import { fireberryRecordUrl } from '@/lib/embed'
import { COLUMN_LABELS, DEFAULT_VIEW, applyView, type OpsColumnKey, type OpsViewDefinition } from '@/lib/ops-views'
import type { OpsChoices, OpsFormConfig, OpsFormRow, OpsSendResult } from '@/server/ops-forms/ops-forms'
import type { OpsView } from '@/server/ops-forms/views'
import { NewOpsFormDrawer, type OpsPrefill } from './NewOpsFormDrawer'
import { OpsFormDrawer } from './OpsFormDrawer'
import { OpsViewEditor } from './OpsViewEditor'
import { StateChip, api, errorText, formatWhen, primary, relative, textLink } from './shared'

/** '2026-12-15' as '15.12.26'. */
const shortDay = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return `${Number(d)}.${Number(m)}.${y.slice(2)}`
}

/**
 * The operations screen: every form sent to a customer and where it stands.
 * A table on wide screens, a stack of cards on a phone; the whole story of
 * one form opens in a drawer.
 */
const FILTERS: OpsFilter[] = ['all', 'waiting', 'submitted', 'working', 'handled']
const waiting = (row: OpsFormRow) => row.state !== 'submitted' && row.state !== 'handled'
/** A status tab as view filters, so "save as a view" from it keeps what was on screen. */
const STATUS_FILTERS: Record<OpsFilter, (stages: { id: string }[]) => OpsViewDefinition['filters']> = {
  all: () => ({}),
  waiting: () => ({ states: ['draft', 'sent', 'opened', 'filling'] }),
  submitted: () => ({ states: ['submitted'] }),
  working: (stages) => ({ states: stages.map((s) => `stage:${s.id}`) }),
  handled: () => ({ states: ['handled'] }),
}

export function OpsFormsTable({
  rows,
  counts,
  filter,
  config,
  openId,
  basePath = '/operations',
  record,
  toolbar,
  views = [],
  viewId,
  choices,
  openCrmRecord,
}: {
  rows: OpsFormRow[]
  counts: Record<OpsFilter, number>
  filter: OpsFilter
  config: OpsFormConfig
  isAdmin: boolean
  /** A form to open straight away: where the bell and the email land. */
  openId?: string
  /** Where this list lives: the dashboard, or the area inside the CRM. */
  basePath?: string
  /** Inside one CRM record: only that record's forms, no filters, and a new form starts from what the record knows. */
  record?: { ref: string; prefill?: OpsPrefill }
  /** Shown beside the send button (the CRM's "open the full XTRA Sign"). */
  toolbar?: React.ReactNode
  /** Saved views the person may use, and the one on screen (rows then come unfiltered, and the view filters them). */
  views?: OpsView[]
  viewId?: string
  choices?: OpsChoices
  /** Inside the CRM: move it to a record; false when it cannot, and the link opens the record in a tab instead. */
  openCrmRecord?: (objectType: number, id: string) => boolean
}) {
  const filterHref = (key: OpsFilter) => (key === 'all' ? basePath : `${basePath}?filter=${key}`)
  const viewHref = (id: string) => `${basePath}?view=${id}`
  const active = views.find((v) => v.id === viewId) ?? null
  const definition: OpsViewDefinition = active?.definition ?? DEFAULT_VIEW
  const [editor, setEditor] = useState<'new' | 'edit' | null>(null)
  const router = useRouter()
  const [cardId, setCardId] = useState<string | null>(openId ?? null)
  const [newOpen, setNewOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, { tone: 'ok' | 'error'; text: string }>>({})
  const [query, setQuery] = useState('')
  const typed = useDeferredValue(query)
  // Every word must appear somewhere in the row: customer, order, contact, account manager or sender.
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const inView = active ? applyView(rows, definition) : rows
  const shownRows = words.length === 0 ? inView : inView.filter((row) => {
    const hay = [row.customerName, row.orderNumber, row.contactName, row.accountManager, row.sentBy, row.phone, row.email, row.eventType].filter(Boolean).join(' ').toLowerCase()
    return words.every((w) => hay.includes(w))
  })

  // Stable closers: the drawer re-takes focus whenever its onClose changes.
  const closeCard = useCallback(() => {
    setCardId(null)
    // Take the form out of the address, so the same link opens it again next time.
    if (openId) router.replace(filter === 'all' ? basePath : `${basePath}?filter=${filter}`, { scroll: false })
    router.refresh()
  }, [openId, filter, basePath, router])
  const closeNew = useCallback(() => {
    setNewOpen(false)
    router.refresh()
  }, [router])

  /** "תזכורת עכשיו" from the row: by SMS when the form has a phone, by email when it does not. */
  async function remind(row: OpsFormRow) {
    setBusyId(row.id)
    setNotes((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== row.id)))
    const attempt = crypto.randomUUID()
    const send = (channel: 'sms' | 'email') => api<OpsSendResult & { state?: string }>(`/api/ops-forms/${row.id}/send`, 'POST', { channel, attemptKey: `${attempt}:${channel}`, reminder: row.state !== 'draft' })
    let channel: 'sms' | 'email' = 'sms'
    let result = await send(channel)
    // The row does not say which addresses the form has; "not eligible" on SMS means there is no phone.
    if (!result.ok && result.data?.state === 'not_eligible') {
      channel = 'email'
      result = await send(channel)
    }
    const done = row.state === 'draft' ? 'נשלח' : 'התזכורת נשלחה'
    setNotes((all) => ({ ...all, [row.id]: result.ok ? { tone: 'ok', text: `${done} ב${channel === 'sms' ? '־SMS' : 'מייל'}` } : { tone: 'error', text: errorText(result, 'השליחה נכשלה. נסו שוב.') } }))
    setBusyId(null)
    if (result.ok) router.refresh()
  }

  const sendButton = (
    <button type="button" onClick={() => setNewOpen(true)} className={primary}>
      {record && counts.all > 0 ? 'טופס נוסף' : 'שליחת טופס ללקוח'}
    </button>
  )

  const customer = (row: OpsFormRow) => (
    <>
      <button type="button" onClick={() => setCardId(row.id)} className={`block min-h-11 text-start text-base font-bold hover:underline ${row.customerName ? 'text-fg' : 'font-normal text-muted'}`}>
        {row.customerName ?? 'הלקוח ימלא'}
      </button>
      <div className="text-sm text-muted">
        {[row.contactName, row.orderNumber && !definition.columns.includes('quote') ? `הזמנה ${row.orderNumber}` : null].filter(Boolean).map((part, i) => (
          <span key={i}>
            {i ? ' · ' : ''}
            <bdi>{part}</bdi>
          </span>
        ))}
      </div>
    </>
  )
  const state = (row: OpsFormRow) => {
    const { done, total } = row.progress ?? { done: 0, total: 0 }
    return (
      <>
        <StateChip state={row.state} stage={row.stage} />
        {row.state === 'filling' ? (
          <>
            <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="התקדמות המילוי">
              <div className="h-full rounded-full bg-amber-600" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
            </div>
            <div className="mt-1 text-sm text-muted">
              {done} מתוך {total} פרטים
            </div>
          </>
        ) : null}
        {row.note ? <div className="mt-1 text-sm text-muted">{row.note}</div> : null}
      </>
    )
  }
  /** When the gift goes out to the employees: the day, and the hour when chosen. */
  const distribution = (row: OpsFormRow) =>
    row.distribution?.date ? (
      <span className="whitespace-nowrap font-medium">
        <bdi dir="ltr">{shortDay(row.distribution.date)}</bdi>
        {row.distribution.hour ? (
          <span className="text-muted">
            {' '}
            · <bdi dir="ltr">{row.distribution.hour}</bdi>
          </span>
        ) : null}
      </span>
    ) : (
      <span className="text-muted">—</span>
    )
  const muted = (text: string | null) => (text ? <span>{text}</span> : <span className="text-muted">—</span>)
  const sentDay = (row: OpsFormRow) => (row.sentAt ? <span className="whitespace-nowrap" suppressHydrationWarning>{formatWhen(row.sentAt)}</span> : <span className="text-muted">טרם נשלח</span>)
  const files = (row: OpsFormRow) => (row.fileCount > 0 ? <span className="whitespace-nowrap">{row.fileCount === 1 ? 'קובץ אחד' : `${row.fileCount} קבצים`}</span> : <span className="text-muted">—</span>)
  const action = (row: OpsFormRow) => (
    <>
      <span className="flex flex-wrap items-center gap-x-4">
        {waiting(row) && row.reachable ? (
          <button type="button" disabled={busyId === row.id} onClick={() => void remind(row)} className={textLink}>
            {busyId === row.id ? 'שולחים…' : row.state === 'draft' ? 'שליחה' : 'תזכורת עכשיו'}
          </button>
        ) : null}
        <button type="button" onClick={() => setCardId(row.id)} className={textLink}>
          פתיחה
        </button>
      </span>
      {notes[row.id] ? (
        <p role={notes[row.id].tone === 'error' ? 'alert' : 'status'} className={`max-w-56 text-sm ${notes[row.id].tone === 'error' ? 'text-red-800' : 'text-green-800'}`}>
          {notes[row.id].text}
        </p>
      ) : null}
    </>
  )

  // Newest first by default; "הפצה" sorts by the day the gift goes out, soonest first, unanswered last.
  const [byDistribution, setByDistribution] = useState(definition.sort === 'distribution')
  const sorted = byDistribution && definition.sort !== 'distribution'
    ? [...shownRows].sort((a, b) => {
        const ka = a.distribution?.date ? `${a.distribution.date} ${a.distribution.hour ?? '99'}` : '~'
        const kb = b.distribution?.date ? `${b.distribution.date} ${b.distribution.hour ?? '99'}` : '~'
        return ka.localeCompare(kb)
      })
    : shownRows

  const clip = (text: string | null) => (text ? <span className="line-clamp-2 block max-w-64 whitespace-pre-line" title={text}>{text}</span> : <span className="text-muted">—</span>)
  const when = (iso: string | null) => (iso ? <span className="whitespace-nowrap" suppressHydrationWarning>{formatWhen(iso)}</span> : <span className="text-muted">—</span>)
  const CELLS: Record<OpsColumnKey, (row: OpsFormRow) => React.ReactNode> = {
    customer,
    quote: (row) =>
      row.quoteId ? (
        <a
          href={fireberryRecordUrl(13, row.quoteId)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            e.stopPropagation()
            if (openCrmRecord?.(13, row.quoteId!)) e.preventDefault()
          }}
          className="inline-flex min-h-8 items-center gap-1 font-semibold text-brand underline-offset-4 hover:underline"
          title="פתיחת הצעת המחיר ב-Fireberry"
        >
          <bdi dir="ltr">{row.orderNumber ?? 'הצעת מחיר'}</bdi>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-3.5" aria-hidden="true">
            <path d="M8 4H4v12h12v-4M11 4h5v5M16 4l-7 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      ) : row.orderNumber ? (
        <bdi dir="ltr">{row.orderNumber}</bdi>
      ) : (
        <span className="text-muted">—</span>
      ),
    contact: (row) => muted(row.contactName),
    order: (row) => (row.orderNumber ? <bdi dir="ltr">{row.orderNumber}</bdi> : <span className="text-muted">—</span>),
    phone: (row) => (row.phone ? <bdi dir="ltr" className="whitespace-nowrap">{row.phone.replace(/^\+972/, '0')}</bdi> : <span className="text-muted">—</span>),
    email: (row) => (row.email ? <bdi dir="ltr">{row.email}</bdi> : <span className="text-muted">—</span>),
    state,
    distribution,
    event: (row) => muted(row.eventType),
    banners: (row) => muted(row.banners),
    greeting: (row) => clip(row.greeting),
    notes: (row) => clip(row.notes),
    internalNote: (row) => clip(row.internalNote),
    sent: sentDay,
    submitted: (row) => when(row.submittedAt),
    sender: (row) => muted(row.sentBy),
    manager: (row) => muted(row.accountManager),
    files,
    activity: (row) => <span className="whitespace-nowrap" suppressHydrationWarning>{relative(row.lastActivityAt)}</span>,
    nextReminder: (row) => (!waiting(row) ? <span className="text-muted">—</span> : when(row.nextReminderAt)),
  }
  const COLUMNS = definition.columns.map((key) => ({ key, label: COLUMN_LABELS[key], cell: CELLS[key] }))

  return (
    <section className={`flex flex-col gap-4 ${record ? 'mt-0' : 'mt-5'}`}>
      {counts.all === 0 ? (
        <div className={`rounded-[var(--radius-card)] border border-dashed border-line bg-surface px-6 text-center ${record ? 'py-8' : 'py-16'}`}>
          <h2 className="text-lg font-semibold text-fg">{record ? 'עוד לא נשלח טופס תפעול להזמנה הזו' : 'עוד לא נשלחו טפסים'}</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted">{record ? 'הלקוח יקבל קישור אישי, ימלא את הפרטים להזמנה, והם יופיעו כאן.' : 'שלחו ללקוח טופס אישי, והפרטים להזמנה יגיעו לכאן.'}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {sendButton}
            {toolbar}
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav className={record ? 'hidden' : 'flex flex-wrap items-center gap-2'} aria-label="תצוגות">
              {FILTERS.map((key) => {
                const on = !active && filter === key
                return (
                  <Link key={key} href={filterHref(key)} aria-current={on ? 'page' : undefined} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm ${on ? 'border-slate-900 bg-slate-900 font-semibold text-white' : 'border-line bg-surface text-fg hover:border-brand'}`}>
                    {FILTER_LABELS[key]}
                    <span className={`rounded-full px-1.5 text-xs font-semibold ${on ? 'bg-white/20' : 'bg-bg text-muted'}`}>{counts[key] ?? 0}</span>
                  </Link>
                )
              })}
              {views.length ? <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" /> : null}
              {views.map((v) => {
                const on = v.id === active?.id
                return (
                  <Link key={v.id} href={viewHref(v.id)} aria-current={on ? 'page' : undefined} title={v.shared ? `תצוגה של ${v.ownerName ?? 'הצוות'}, גלויה לכולם` : 'תצוגה אישית'} className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm ${on ? 'border-indigo-700 bg-indigo-700 font-semibold text-white' : 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:border-indigo-400'}`}>
                    {v.shared ? null : (
                      <svg viewBox="0 0 20 20" className="size-3.5" fill="currentColor" aria-hidden="true">
                        <path d="M10 2a4 4 0 0 0-4 4v2H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-1V6a4 4 0 0 0-4-4Zm-2 6V6a2 2 0 1 1 4 0v2H8Z" />
                      </svg>
                    )}
                    {v.name}
                    {on ? <span className="rounded-full bg-white/20 px-1.5 text-xs font-semibold">{inView.length}</span> : null}
                  </Link>
                )
              })}
              <button type="button" onClick={() => setEditor('new')} className="inline-flex min-h-11 items-center rounded-full border border-dashed border-line px-4 text-sm text-muted hover:border-brand hover:text-fg">
                + תצוגה חדשה
              </button>
            </nav>
            <div className="flex flex-wrap items-center gap-2">
              {toolbar}
              {sendButton}
            </div>
          </div>

          {rows.length > 0 && !record ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="block min-w-0 flex-1 sm:max-w-md">
                <span className="sr-only">חיפוש טופס</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="חיפוש לפי לקוח, מספר הזמנה, איש קשר, טלפון או מנהל תיק"
                  className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-fg outline-none focus:border-brand"
                />
              </label>
              <button type="button" onClick={() => setEditor(active?.canEdit ? 'edit' : 'new')} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-fg hover:border-brand">
                <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M3 5h14M6 10h8M8.5 15h3" strokeLinecap="round" />
                </svg>
                {active?.canEdit ? 'עריכת התצוגה' : 'עמודות ומסננים'}
              </button>
            </div>
          ) : null}

          {rows.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-line bg-surface px-6 py-12 text-center text-sm text-muted">אין טפסים במצב הזה.</p>
          ) : shownRows.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-line bg-surface px-6 py-12 text-center text-sm text-muted">
              {words.length ? (
                <>
                  לא נמצא טופס שמתאים ל&quot;{typed.trim()}&quot;.{' '}
                  <button type="button" onClick={() => setQuery('')} className={textLink}>
                    ניקוי החיפוש
                  </button>
                </>
              ) : (
                // The view's own filters match nothing yet: not a failed search, so it is not worded as one.
                <>אין כרגע טפסים בתצוגה הזו. טופס יופיע כאן ברגע שיתאים למסננים שלה.</>
              )}
            </p>
          ) : record ? (
            // Inside one quote: a line per form, the few things that matter at a glance; the rest is one click away.
            <ul className="flex flex-col gap-2">
              {sorted.map((row) => (
                <li key={row.id} className="rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-fg">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <StateChip state={row.state} stage={row.stage} />
                      {row.note ? <span className="text-muted">{row.note}</span> : row.state === 'filling' ? <span className="text-muted">{row.progress.done} מתוך {row.progress.total} פרטים</span> : null}
                    </div>
                    <div onClick={(e) => e.stopPropagation()}>{action(row)}</div>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted">
                    <span>נשלח: {sentDay(row)}</span>
                    <span>הפצה: {distribution(row)}</span>
                    {row.fileCount > 0 ? <span>{files(row)}</span> : null}
                    <span>שלח: {row.sentBy}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <>
              {/* Wide screens: the table, every column a person needs; scrolls sideways inside its frame when the screen is narrow. */}
              <div className="hidden overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface sm:block">
                <table className="w-full text-start text-sm text-fg">
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      {COLUMNS.map((c) => (
                        <th key={c.key} scope="col" className="whitespace-nowrap px-3 py-3 text-start font-semibold" aria-sort={c.key === 'distribution' && byDistribution ? 'ascending' : undefined}>
                          {c.key === 'distribution' ? (
                            <button type="button" onClick={() => setByDistribution((v) => !v)} className="inline-flex min-h-8 items-center gap-1 font-semibold hover:text-fg">
                              {c.label}
                              <span aria-hidden="true">{byDistribution ? '▲' : '↕'}</span>
                              <span className="sr-only">{byDistribution ? '(ממוין לפי מועד ההפצה, לחצו לביטול)' : '(לחצו למיון לפי מועד ההפצה)'}</span>
                            </button>
                          ) : (
                            c.label
                          )}
                        </th>
                      ))}
                      <th scope="col" className="px-3 py-3">
                        <span className="sr-only">פעולה</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {sorted.map((row) => (
                      <tr key={row.id} onClick={() => setCardId(row.id)} className="cursor-pointer align-middle hover:bg-bg">
                        {COLUMNS.map((c) => (
                          <td key={c.key} className="px-3 py-2">
                            {c.cell(row)}
                          </td>
                        ))}
                        <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                          {action(row)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* A phone: the same rows, each as a card, so nothing scrolls sideways. */}
              <ul className="flex flex-col gap-3 sm:hidden">
                {sorted.map((row) => (
                  <li key={row.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm text-fg">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">{customer(row)}</div>
                      <div className="shrink-0 text-end">{state(row)}</div>
                    </div>
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
                      {COLUMNS.filter((c) => !['customer', 'state'].includes(c.key)).map((c) => (
                        <div key={c.key} className="contents">
                          <dt className="text-muted">{c.label}</dt>
                          <dd>{c.cell(row)}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="mt-2">{action(row)}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {cardId ? <OpsFormDrawer key={cardId} id={cardId} onClose={closeCard} /> : null}
      {editor ? (
        <OpsViewEditor
          // A new view starts from what is on screen: this view's columns and filters, or the status tab's.
          start={active ? definition : { ...DEFAULT_VIEW, filters: STATUS_FILTERS[filter](config.stages ?? []) }}
          editing={editor === 'edit' ? active : null}
          choices={{ managers: choices?.managers ?? [], senders: choices?.senders ?? [], events: choices?.events ?? [], stages: config.stages ?? [] }}
          onClose={() => setEditor(null)}
          onSaved={(id) => {
            setEditor(null)
            router.push(id ? viewHref(id) : basePath)
            router.refresh()
          }}
        />
      ) : null}
      {newOpen ? <NewOpsFormDrawer config={config} onClose={closeNew} prefill={record?.prefill} externalRef={record?.ref} /> : null}
    </section>
  )
}
