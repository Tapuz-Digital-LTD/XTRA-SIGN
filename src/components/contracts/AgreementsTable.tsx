'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { AfterSign } from '@/components/contracts/AfterSign'
import { InviteStatus } from '@/components/contracts/InviteStatus'
import { Drawer } from '@/components/ui/Drawer'
import type { TrackRow, Tracking } from '@/server/contracts/invites'

/**
 * Every agreement in one list — signed, and sent but not signed yet — with
 * what can be done about each. The same screen on the dashboard and inside
 * the CRM; only the way a supplier's name opens differs.
 */
export type TrackFilter = 'all' | 'open' | 'signed'
const FILTERS: { key: TrackFilter; label: string }[] = [
  { key: 'all', label: 'הכול' },
  { key: 'open', label: 'ממתינים לחתימה' },
  { key: 'signed', label: 'נחתמו' },
]
const STATE: Record<TrackRow['state'], { label: string; tone: string }> = {
  signed: { label: 'נחתם', tone: 'bg-green-100 text-green-800' },
  open: { label: 'ממתין לחתימה', tone: 'bg-amber-100 text-amber-900' },
  cancelled: { label: 'בוטל', tone: 'bg-gray-100 text-gray-700' },
}
const SUPPLIER_OBJECT = 1000
const dateTime = (iso: string) => new Date(iso).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })
const btn = 'inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-3 text-sm font-medium text-fg hover:border-brand'
const field = 'min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg outline-none focus:border-brand'

export function AgreementsTable({ data, filter, q, basePath, openCrmRecord, empty }: { data: Tracking; filter: TrackFilter; q: string; basePath: string; openCrmRecord?: (objectType: number, id: string) => boolean; empty?: React.ReactNode }) {
  const router = useRouter()
  const [openKey, setOpenKey] = useState<string | null>(null)
  const open = data.rows.find((r) => r.key === openKey) ?? null
  const href = (state: TrackFilter) => {
    const params = new URLSearchParams()
    if (state !== 'all') params.set('state', state)
    if (q) params.set('q', q)
    const query = params.toString()
    return query ? `${basePath}?${query}` : basePath
  }
  const close = () => {
    setOpenKey(null)
    router.refresh()
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav className="flex flex-wrap gap-2" aria-label="סינון">
          {FILTERS.map((f) => (
            <Link key={f.key} href={href(f.key)} aria-current={filter === f.key ? 'page' : undefined} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm transition ${filter === f.key ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-fg hover:border-brand'}`}>
              {f.label}
              <span className={`tabular-nums text-xs ${filter === f.key ? 'text-white/85' : 'text-muted'}`}>{data.counts[f.key]}</span>
            </Link>
          ))}
        </nav>
        <form className="flex min-w-64 flex-1 gap-2 sm:max-w-md" action={basePath}>
          {filter !== 'all' ? <input type="hidden" name="state" value={filter} /> : null}
          <input name="q" defaultValue={q} aria-label="חיפוש" placeholder="חיפוש לפי שם עסק, ח.פ או חותם" className={field} />
          <button className={btn}>חיפוש</button>
        </form>
      </div>

      {data.rows.length === 0 ? (
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-8 text-center">{q || filter !== 'all' || !empty ? <p className="font-semibold text-fg">לא נמצאו הסכמים</p> : empty}</div>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
          <table className="w-full text-sm">
            <thead className="bg-bg text-right text-xs text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">עסק</th>
                <th className="px-4 py-3 font-medium">ח.פ</th>
                <th className="px-4 py-3 font-medium">סטטוס</th>
                <th className="px-4 py-3 font-medium">מתי</th>
                <th className="px-4 py-3 font-medium">על ידי</th>
                <th className="px-4 py-3 font-medium">Fireberry</th>
                <th className="px-4 py-3 font-medium">
                  <span className="sr-only">פעולות</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((r) => (
                <tr key={r.key}>
                  <td className="px-4 py-3 font-medium text-fg">
                    {openCrmRecord && r.crmSupplierId ? (
                      <button type="button" className="min-h-11 text-start font-medium text-brand underline-offset-4 hover:underline" title="פתיחת כרטיס הספק ב-Fireberry" onClick={() => openCrmRecord(SUPPLIER_OBJECT, r.crmSupplierId!)}>
                        {r.businessName ?? 'ספק'}
                      </button>
                    ) : (
                      (r.businessName ?? '—')
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>
                    {r.taxId ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${STATE[r.state].tone}`}>{STATE[r.state].label}</span>
                    {r.state === 'open' && r.invite?.reminderCount ? <span className="ms-2 whitespace-nowrap text-xs text-muted">{r.invite.reminderCount === 1 ? 'תזכורת אחת' : `${r.invite.reminderCount} תזכורות`}</span> : null}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted" suppressHydrationWarning>
                    {r.state === 'signed' ? '' : 'נשלח '}
                    {dateTime(r.at)}
                  </td>
                  <td className="px-4 py-3">{r.by ?? '—'}</td>
                  <td className="px-4 py-3">
                    {!r.contract ? (
                      <span className="text-xs text-muted">—</span>
                    ) : r.contract.crmSavedAt ? (
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">נשמר</span>
                    ) : r.contract.crmError ? (
                      <span className="whitespace-nowrap rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">לא הושלם</span>
                    ) : (
                      <span className="whitespace-nowrap text-xs text-muted">עדיין לא</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      {r.contract ? (
                        <a href={`/api/contracts/${r.contract.id}/pdf`} target="_blank" rel="noreferrer" className={btn}>
                          PDF
                        </a>
                      ) : null}
                      {r.state !== 'cancelled' ? (
                        <button type="button" className={btn} onClick={() => setOpenKey(r.key)}>
                          פעולות
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Drawer open={open !== null} onClose={close} title={open ? (open.businessName ?? 'הסכם') : ''} width="max-w-xl">
        {open?.contract ? (
          <div className="sa sa-embed" dir="rtl">
            <AfterSign
              key={open.key}
              endpoint={`/api/contracts/${open.contract.id}/actions`}
              wait={false}
              info={{ title: open.contract.title, businessName: open.businessName ?? '', contactName: open.contract.contactName, mobile: open.contract.mobile, link: open.contract.link, pdfHref: `/api/contracts/${open.contract.id}/pdf`, fileName: `${open.contract.title}.pdf` }}
            />
          </div>
        ) : open?.invite ? (
          <InviteStatus key={open.key} invite={open.invite} onChange={() => router.refresh()} />
        ) : null}
      </Drawer>
    </>
  )
}
