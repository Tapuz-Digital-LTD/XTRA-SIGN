'use client'

import { DeleteDialog } from '@/components/deletion/DeleteDialog'
import { RowMenu } from '@/components/deletion/RowMenu'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { CompanyForm } from '@/components/companies/CompanyForm'
import { LINKED_NOTE, SourceBadge, isLinked } from '@/components/companies/SourceBadge'
import { withSource } from '@/components/companies/SourceGate'
import { AddToGroupButton } from '@/components/groups/AddToGroupButton'
import { currentUrlFor, withReturnTo } from '@/lib/return-to'
import { NewGroupButton } from '@/components/groups/NewGroupButton'
import type { CompanyListItem, CompanySource } from '@/server/companies/companies'

/**
 * One space (suppliers or customers), one source at a time: a searchable,
 * dense table of either XTRA Sign's own records or the CRM mirror. Which side
 * is in the URL (`?source=`), so search, group chips and the empty state all
 * refer to it — a CRM row is never among the XTRA Sign rows, and vice versa.
 *
 * Search is live — it filters name, ח.פ and contact as you type, no button or
 * Enter — and runs in the query, not over the loaded rows.
 */
export function CompanyList({
  companies,
  kind,
  noun,
  search,
  groups,
  activeGroup,
  source,
  crmEnabled,
  isAdmin = false,
  archivedView = false,
}: {
  companies: CompanyListItem[]
  kind: 'supplier' | 'customer'
  noun: string
  /** The active server-side search term (from the URL). */
  search: string
  /** The groups for this kind, shown as filter chips. */
  groups: { id: string; name: string; companyCount: number }[]
  /** The group currently filtered on, from the URL. */
  activeGroup: string | null
  /** Which side the rows are from (from the URL). */
  source: CompanySource
  crmEnabled: boolean
  isAdmin?: boolean
  /** The archive instead of the active list. */
  archivedView?: boolean
}) {
  const router = useRouter()
  // This list, filters and all: a card opened from it comes back here.
  const here = currentUrlFor(usePathname(), useSearchParams())
  const [removing, setRemoving] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function setArchived(id: string, archived: boolean) {
    const response = await fetch('/api/deletion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'company', id, mode: archived ? 'archive' : 'restore' }),
    })
    const data = await response.json().catch(() => null)
    setNotice(data?.message ?? data?.error?.message ?? null)
    router.refresh()
  }

  const menuFor = (company: CompanyListItem) => (
    <RowMenu
      items={[
        { label: 'פתיחה', onSelect: () => router.push(withReturnTo(`/companies/${company.id}`, here)) },
        { label: 'עריכה', onSelect: () => router.push(withReturnTo(`/companies/${company.id}?edit=1`, here)) },
        { label: archivedView ? 'החזרה מהארכיון' : 'ארכיון', onSelect: () => void setArchived(company.id, !archivedView) },
        { label: 'מחיקה', danger: true, onSelect: () => setRemoving(company.id) },
      ]}
    />
  )
  const [adding, setAdding] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState(search)
  const [syncing, setSyncing] = useState(false)
  const [confirmSync, setConfirmSync] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)

  const pluralNoun = noun === 'ספק' ? 'ספקים' : 'לקוחות'
  const basePath = kind === 'supplier' ? '/suppliers' : '/customers'

  // Debounced server-side search: the dataset is far larger than one page, so
  // filtering must happen in the query, not over the loaded rows. As-you-type,
  // no button, no Enter — the URL is pushed 300ms after the last keystroke.
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    const t = setTimeout(() => {
      router.push(withSource(basePath, source, { q: query.trim() || undefined }))
    }, 300)
    return () => clearTimeout(t)
  }, [query, basePath, source, router])

  async function sync() {
    setConfirmSync(false)
    setSyncing(true)
    setSyncMsg(null)
    setSyncError(null)
    try {
      const response = await fetch('/api/crm/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setSyncError(data?.error?.message ?? 'הסנכרון נכשל.')
        return
      }
      const c = data.counts
      let msg = `נוספו ${c.added} · עודכנו ${c.updated} · ללא שינוי ${c.unchanged}`
      if (c.failed > 0) msg += ` · נכשלו ${c.failed}`
      if (Array.isArray(data.errors) && data.errors.length > 0) msg += ` — ${data.errors.join(' ')}`
      setSyncMsg(msg)
      router.refresh()
    } catch {
      setSyncError('הסנכרון נכשל. בדקו את החיבור לאינטרנט.')
    } finally {
      setSyncing(false)
    }
  }

  const allVisibleSelected = companies.length > 0 && companies.every((c) => selected.has(c.id))
  const selectedList = [...selected]

  const toggleOne = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // Selects exactly what is on screen — never rows the user cannot see, which
  // is how the wrong companies end up in a bulk action.
  const toggleAllVisible = () =>
    setSelected((current) => {
      const next = new Set(current)
      if (allVisibleSelected) for (const c of companies) next.delete(c.id)
      else for (const c of companies) next.add(c.id)
      return next
    })

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setAdding((v) => !v)}
          className="inline-flex min-h-11 items-center rounded-lg bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)]"
        >
          <span aria-hidden="true" className="me-1">+</span>
          {`הוספת ${noun}`}
        </button>

        {/* The sync fills the CRM side; on the XTRA Sign side it would only
            raise "I synced, where are they?". */}
        {crmEnabled && source === 'crm' ? (
          <button
            type="button"
            onClick={() => setConfirmSync(true)}
            disabled={syncing}
            className="inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-4 text-sm font-medium text-fg transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            {syncing ? 'מסנכרן…' : '↻ סנכרון מ-Fireberry'}
          </button>
        ) : null}

        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-muted">⌕</span>
          <label htmlFor="company-search" className="sr-only">{`חיפוש ${pluralNoun}`}</label>
          <input
            id="company-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חיפוש לפי שם, ח.פ או איש קשר"
            className="min-h-11 w-full rounded-lg border border-line bg-surface pe-9 ps-3 text-sm"
          />
        </div>
      </div>


      {confirmSync ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setConfirmSync(false)}>
          <div className="w-full max-w-sm rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-fg">להתחיל סנכרון מ-Fireberry?</h2>
            <p className="mt-2 text-sm text-muted">
              ייובאו {pluralNoun} חדשים ומעודכנים מה-CRM. הפעולה מייבאת רק את מה שהשתנה מאז הסנכרון האחרון.
            </p>
            <div className="mt-5 flex gap-2">
              <button type="button" onClick={sync} className="min-h-11 flex-1 rounded-lg bg-brand text-sm font-medium text-white hover:bg-[var(--color-accent-hover)]">
                כן, התחל סנכרון
              </button>
              <button type="button" onClick={() => setConfirmSync(false)} className="min-h-11 flex-1 rounded-lg border border-line bg-white text-sm text-fg hover:bg-slate-50">
                לא
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {syncMsg ? (
        <p role="status" className="rounded-lg border border-line bg-surface p-3 text-sm text-fg">{syncMsg}</p>
      ) : null}
      {syncError ? (
        <p role="alert" className="rounded-lg border border-danger/30 bg-red-50 p-3 text-sm text-danger">{syncError}</p>
      ) : null}

      {adding ? (
        <CompanyForm kind={kind} noun={noun} crmAvailable={crmEnabled} onCancel={() => setAdding(false)} onDone={() => setAdding(false)} />
      ) : null}

      {groups.length > 0 ? (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="סינון לפי פרויקט">
          {/* Horizontal and scrollable: a long list of groups must not push the
              table off the screen, and on a phone this is a natural swipe. */}
          <Link
            href={withSource(basePath, source, { q: search || undefined })}
            className={`inline-flex min-h-9 shrink-0 items-center rounded-full px-3 text-sm transition-colors ${
              activeGroup ? 'bg-surface text-muted hover:text-fg' : 'bg-brand text-white'
            }`}
          >
            הכול
          </Link>
          {groups.map((group) => (
            <Link
              key={group.id}
              href={withSource(basePath, source, { q: search || undefined, group: group.id })}
              className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm transition-colors ${
                activeGroup === group.id ? 'bg-brand text-white' : 'bg-surface text-muted hover:text-fg'
              }`}
            >
              <span className="max-w-40 truncate">{group.name}</span>
              <span className={`text-xs tabular-nums ${activeGroup === group.id ? 'text-white/80' : 'text-muted'}`}>
                {group.companyCount}
              </span>
            </Link>
          ))}
        </div>
      ) : null}

      {selected.size > 0 ? (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-brand bg-blue-50 px-3 py-2">
          <span className="text-sm font-semibold text-fg">נבחרו {selectedList.length}</span>
          <button type="button" onClick={() => downloadCsv(companies.filter((c) => selected.has(c.id)))} className="inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-3 text-sm text-fg transition hover:border-brand">ייצוא</button>
          <AddToGroupButton companyIds={selectedList} onDone={() => setSelected(new Set())} />
          <NewGroupButton companyIds={selectedList} label="צור פרויקט מהבחירה" defaultKind={kind} />
          <button type="button" onClick={() => setSelected(new Set())} className="ms-auto inline-flex min-h-11 items-center px-2 text-sm text-brand underline-offset-4 hover:underline">
            ביטול
          </button>
        </div>
      ) : null}

      {companies.length === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-dashed border-line bg-surface px-6 py-12 text-center">
          <p className="text-sm font-medium text-fg">
            {search.trim() ? `לא נמצאו ${pluralNoun} מתאימים` : source === 'crm' ? `אין ${pluralNoun} מ-CRM` : `עדיין אין ${pluralNoun}`}
          </p>
          <p className="mt-1 text-sm text-muted">
            {search.trim()
              ? 'נסו חיפוש אחר, או נקו את הסינון.'
              : source === 'crm'
                ? crmEnabled
                  ? 'סנכרנו מ-Fireberry כדי להביא אותם לכאן.'
                  : 'רשומות CRM מגיעות לכאן בסנכרון מ-Fireberry.'
                : `כשתוסיפו ${noun}, הוא יופיע כאן עם כל המסמכים שנשלחו אליו.`}
          </p>
          {/* A real way out of the empty state: the same add / sync / clear the full screen offers. */}
          {search.trim() ? (
            <button type="button" onClick={() => setQuery('')} className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-4 text-sm font-medium text-fg transition hover:border-brand">
              ניקוי החיפוש
            </button>
          ) : source === 'crm' ? (
            crmEnabled ? (
              <button type="button" onClick={() => setConfirmSync(true)} disabled={syncing} className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)] disabled:opacity-60">
                {syncing ? 'מסנכרן…' : 'סנכרון מ-Fireberry'}
              </button>
            ) : null
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--color-accent-hover)]">
              <span aria-hidden="true" className="me-1">+</span>
              הוספה
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Phones get cards; an eight-column table on 375px is not a screen. */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {companies.map((company) => (
              <li key={company.id} className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <label className="flex min-w-0 items-start gap-3" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      className="mt-1 size-4"
                      checked={selected.has(company.id)}
                      onChange={() => toggleOne(company.id)}
                      aria-label={`בחירת ${company.name}`}
                    />
                    <span className="min-w-0">
                      <Link href={withReturnTo(`/companies/${company.id}`, here)} className="block truncate font-medium text-fg hover:underline">
                        {company.name}
                      </Link>
                      <span className="mt-0.5 block truncate text-xs text-muted">
                        {[company.contactName, company.contactPhone].filter(Boolean).join(' · ') || '—'}
                      </span>
                      {isLinked(company) ? <span className="mt-0.5 block text-xs text-muted">{LINKED_NOTE}</span> : null}
                    </span>
                  </label>
                  <div className="flex shrink-0 items-center gap-1">
                    {source === 'crm' ? <SourceBadge company={company} /> : null}
                    {menuFor(company)}
                  </div>
                </div>
                <div className="mt-2 flex gap-4 text-xs text-muted">
                  {company.taxId ? <span dir="ltr">{company.taxId}</span> : null}
                  <span>
                    ממתינים: <strong className="text-fg">{company.pendingCount}</strong>
                  </span>
                  <span>
                    נחתמו: <strong className="text-fg">{company.signedCount}</strong>
                  </span>
                </div>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface sm:block">
            <table className="w-full min-w-[46rem] table-fixed text-start text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="w-px px-3 py-3">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      aria-label={`בחירת כל ${companies.length} השורות המוצגות`}
                    />
                  </th>
                  <th className="w-[24%] px-4 py-3 text-start font-medium">{noun === 'ספק' ? 'ספק' : 'לקוח'}</th>
                  <th className="w-[11%] px-4 py-3 text-start font-medium">ח.פ / ע.מ</th>
                  <th className="w-[16%] px-4 py-3 text-start font-medium">איש קשר</th>
                  <th className="w-[13%] px-4 py-3 text-start font-medium">טלפון</th>
                  {/* On the XTRA Sign side every row is XTRA Sign; the column would say nothing. */}
                  {source === 'crm' ? <th className="w-[15%] px-4 py-3 text-start font-medium">מקור</th> : null}
                  <th className="w-[9%] px-3 py-3 text-center font-medium">ממתינים</th>
                  <th className="w-[9%] px-3 py-3 text-center font-medium">נחתמו</th>
                  <th className="w-12 px-1 py-3"><span className="sr-only">פעולות</span></th>
                </tr>
              </thead>
              <tbody>
                {companies.map((company) => (
                  <tr
                    key={company.id}
                    onClick={() => router.push(withReturnTo(`/companies/${company.id}`, here))}
                    className="cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-bg"
                  >
                    <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={selected.has(company.id)}
                        onChange={() => toggleOne(company.id)}
                        aria-label={`בחירת ${company.name}`}
                      />
                    </td>
                    {/* Each cell clips its own text: in a fixed-layout table an
                        unclipped long name spills over the next column. */}
                    <td className="overflow-hidden px-4 py-3 font-medium text-fg">
                      <span className="block truncate" title={company.name}>{company.name}</span>
                    </td>
                    <td className="truncate px-4 py-3 text-muted" dir="ltr">{company.taxId ?? '—'}</td>
                    <td className="truncate px-4 py-3 text-muted">{company.contactName ?? '—'}</td>
                    <td className="truncate px-4 py-3 text-muted" dir="ltr">{company.contactPhone ?? '—'}</td>
                    {source === 'crm' ? (
                      <td className="px-4 py-3">
                        <SourceBadge company={company} />
                        {isLinked(company) ? <span className="mt-1 block text-xs text-muted">{LINKED_NOTE}</span> : null}
                      </td>
                    ) : null}
                    <td className="px-3 py-3 text-center">
                      {company.pendingCount > 0 ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{company.pendingCount}</span>
                      ) : (
                        <span className="text-muted">0</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center">
                      {company.signedCount > 0 ? (
                        <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">{company.signedCount}</span>
                      ) : (
                        <span className="text-muted">0</span>
                      )}
                    </td>
                    <td className="px-1 py-2">{menuFor(company)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {notice ? (
        <p role="status" className="rounded-lg border border-line bg-surface px-4 py-2 text-sm text-fg">
          {notice}
        </p>
      ) : null}
      {removing ? (
        <DeleteDialog
          type="company"
          id={removing}
          noun={noun === 'ספק' ? 'ספק' : 'לקוח'}
          isAdmin={isAdmin}
          open
          onClose={() => setRemoving(null)}
          onDone={(result) => {
            setRemoving(null)
            setNotice(result.message)
            router.refresh()
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * A CSV cell: quoted, with inner quotes doubled. A value Excel would run as a
 * formula (names can come from public forms) gets a leading quote; phone
 * numbers like +972… stay as they are.
 */
const formulaLike = (v: string) => /^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !/^[+-][\d\s()-]*$/.test(v))
const cell = (value: string | null | undefined) => {
  const v = value ?? ''
  return `"${(formulaLike(v) ? `'${v}` : v).replace(/"/g, '""')}"`
}

/** The selected rows as a CSV; Excel opens UTF-8 correctly only with a byte-order mark. */
function downloadCsv(rows: { name: string; taxId: string | null; contactName: string | null; contactPhone: string | null; contactEmail: string | null }[]) {
  const header = ['שם', 'ח.פ / ע.מ', 'איש קשר', 'טלפון', 'אימייל']
  const lines = rows.map((r) => [r.name, r.taxId, r.contactName, r.contactPhone, r.contactEmail].map(cell).join(','))
  const blob = new Blob([`\uFEFF${[header.map(cell).join(','), ...lines].join('\r\n')}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'xtra-sign-export.csv'
  a.click()
  URL.revokeObjectURL(url)
}
