'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useDeferredValue, useState } from 'react'
import { FILTER_LABELS, type OpsFilter } from '@/lib/ops-form'
import type { OpsFormConfig, OpsFormRow, OpsSendResult } from '@/server/ops-forms/ops-forms'
import { NewOpsFormDrawer, type OpsPrefill } from './NewOpsFormDrawer'
import { OpsFormDrawer } from './OpsFormDrawer'
import { StateChip, api, errorText, formatWhen, primary, relative, textLink } from './shared'

/**
 * The operations screen: every form sent to a customer and where it stands.
 * A table on wide screens, a stack of cards on a phone; the whole story of
 * one form opens in a drawer.
 */
const FILTERS: OpsFilter[] = ['all', 'waiting', 'submitted', 'handled']
const waiting = (row: OpsFormRow) => row.state !== 'submitted' && row.state !== 'handled'

export function OpsFormsTable({
  rows,
  counts,
  filter,
  config,
  openId,
  basePath = '/operations',
  record,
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
}) {
  const filterHref = (key: OpsFilter) => (key === 'all' ? basePath : `${basePath}?filter=${key}`)
  const router = useRouter()
  const [cardId, setCardId] = useState<string | null>(openId ?? null)
  const [newOpen, setNewOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, { tone: 'ok' | 'error'; text: string }>>({})
  const [query, setQuery] = useState('')
  const typed = useDeferredValue(query)
  // Every word must appear somewhere in the row: customer, order, contact, account manager or sender.
  const words = typed.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shownRows = words.length === 0 ? rows : rows.filter((row) => {
    const hay = [row.customerName, row.orderNumber, row.contactName, row.accountManager, row.sentBy].filter(Boolean).join(' ').toLowerCase()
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
      {row.contactName ? <div className="text-sm text-muted">{row.contactName}</div> : null}
    </>
  )
  const order = (row: OpsFormRow) => (row.orderNumber ? <span dir="ltr">{row.orderNumber}</span> : <span className="text-muted">הלקוח ימלא</span>)
  const state = (row: OpsFormRow) => {
    const { done, total } = row.progress ?? { done: 0, total: 0 }
    return (
      <>
        <StateChip state={row.state} />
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
  const activity = (row: OpsFormRow) => (
    <>
      <span suppressHydrationWarning>{relative(row.lastActivityAt)}</span>
      {row.fileCount > 0 ? <div className="text-sm text-muted">{row.fileCount === 1 ? 'קובץ אחד' : `${row.fileCount} קבצים`}</div> : null}
    </>
  )
  const nextReminder = (row: OpsFormRow) =>
    !waiting(row) ? <span className="text-muted">אין צורך</span> : row.nextReminderAt ? <span suppressHydrationWarning>{formatWhen(row.nextReminderAt)}</span> : <span className="text-muted">{row.state === 'draft' ? 'טרם נשלח' : 'אין עוד'}</span>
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

  return (
    <section className="mt-5 flex flex-col gap-4">
      {counts.all === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-dashed border-line bg-surface px-6 py-16 text-center">
          <h2 className="text-lg font-semibold text-fg">{record ? 'עוד לא נשלח טופס תפעול להזמנה הזו' : 'עוד לא נשלחו טפסים'}</h2>
          <p className="mx-auto mt-2 max-w-sm text-sm text-muted">{record ? 'הלקוח יקבל קישור אישי, ימלא את הפרטים להזמנה, והם יופיעו כאן.' : 'שלחו ללקוח טופס אישי, והפרטים להזמנה יגיעו לכאן.'}</p>
          <div className="mt-6">{sendButton}</div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav className={record ? 'hidden' : 'flex flex-wrap gap-2'} aria-label="סינון לפי מצב">
              {FILTERS.map((key) => (
                <Link key={key} href={filterHref(key)} aria-current={filter === key ? 'page' : undefined} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm ${filter === key ? 'border-slate-900 bg-slate-900 font-semibold text-white' : 'border-line bg-surface text-fg hover:border-brand'}`}>
                  {FILTER_LABELS[key]}
                  <span className={`rounded-full px-1.5 text-xs font-semibold ${filter === key ? 'bg-white/20' : 'bg-bg text-muted'}`}>{counts[key] ?? 0}</span>
                </Link>
              ))}
            </nav>
            {sendButton}
          </div>

          {rows.length > 0 ? (
            <label className="block">
              <span className="sr-only">חיפוש טופס</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="חיפוש לפי לקוח, מספר הזמנה, איש קשר או מנהל תיק"
                className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-fg outline-none focus:border-brand sm:max-w-md"
              />
            </label>
          ) : null}

          {rows.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-line bg-surface px-6 py-12 text-center text-sm text-muted">אין טפסים במצב הזה.</p>
          ) : shownRows.length === 0 ? (
            <p className="rounded-[var(--radius-card)] border border-line bg-surface px-6 py-12 text-center text-sm text-muted">
              לא נמצא טופס שמתאים ל&quot;{typed.trim()}&quot;.{' '}
              <button type="button" onClick={() => setQuery('')} className={textLink}>
                ניקוי החיפוש
              </button>
            </p>
          ) : (
            <>
              {/* Wide screens: the table. */}
              <div className="hidden overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface sm:block">
                <table className="w-full text-start text-sm text-fg">
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      {['לקוח', 'הזמנה', 'מצב', 'פעילות אחרונה', 'תזכורת הבאה', 'מנהל תיק', 'שלח'].map((h) => (
                        <th key={h} scope="col" className="whitespace-nowrap px-4 py-3 text-start font-semibold">
                          {h}
                        </th>
                      ))}
                      <th scope="col" className="px-4 py-3">
                        <span className="sr-only">פעולה</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {shownRows.map((row) => (
                      <tr key={row.id} onClick={() => setCardId(row.id)} className="cursor-pointer align-middle hover:bg-bg">
                        <td className="px-4 py-2">{customer(row)}</td>
                        <td className="px-4 py-2">{order(row)}</td>
                        <td className="px-4 py-2">{state(row)}</td>
                        <td className="px-4 py-2">{activity(row)}</td>
                        <td className="px-4 py-2">{nextReminder(row)}</td>
                        <td className="px-4 py-2">{row.accountManager ?? <span className="text-muted">—</span>}</td>
                        <td className="px-4 py-2">{row.sentBy}</td>
                        <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                          {action(row)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* A phone: the same rows, each as a card, so nothing scrolls sideways. */}
              <ul className="flex flex-col gap-3 sm:hidden">
                {shownRows.map((row) => (
                  <li key={row.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm text-fg">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">{customer(row)}</div>
                      <div className="shrink-0 text-end">{state(row)}</div>
                    </div>
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
                      <dt className="text-muted">הזמנה</dt>
                      <dd>{order(row)}</dd>
                      <dt className="text-muted">פעילות אחרונה</dt>
                      <dd>{activity(row)}</dd>
                      <dt className="text-muted">תזכורת הבאה</dt>
                      <dd>{nextReminder(row)}</dd>
                      {row.accountManager ? (
                        <>
                          <dt className="text-muted">מנהל תיק</dt>
                          <dd>{row.accountManager}</dd>
                        </>
                      ) : null}
                      <dt className="text-muted">שלח</dt>
                      <dd>{row.sentBy}</dd>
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
      {newOpen ? <NewOpsFormDrawer config={config} onClose={closeNew} prefill={record?.prefill} externalRef={record?.ref} /> : null}
    </section>
  )
}
