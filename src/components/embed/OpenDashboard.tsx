'use client'

import { useState } from 'react'

/**
 * "פתיחת XTRA Sign המלא": the whole dashboard, in its own tab, already signed
 * in. The tab is opened on the click itself (a tab opened after a network
 * round trip is a pop-up the browser blocks), then pointed at the one-time
 * pass once the server has made it.
 */
export function OpenDashboard({ to = '/', className = '' }: { to?: string; className?: string }) {
  const [error, setError] = useState(false)
  async function open() {
    setError(false)
    const tab = window.open('', '_blank')
    try {
      const response = await fetch('/api/embed/dashboard-pass', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }) })
      const data = (await response.json().catch(() => null)) as { url?: string } | null
      if (!response.ok || !data?.url) throw new Error()
      if (tab) {
        tab.opener = null
        tab.location.href = data.url
      } else window.location.href = data.url
    } catch {
      tab?.close()
      setError(true)
    }
  }
  return (
    <span className={`inline-flex flex-col items-start ${className}`}>
      <button type="button" onClick={() => void open()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-fg hover:border-brand">
        פתיחת XTRA Sign המלא
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4" aria-hidden="true">
          <path d="M8 4H4v12h12v-4M11 4h5v5M16 4l-7 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="sr-only">(בלשונית חדשה)</span>
      </button>
      {error ? (
        <span role="alert" className="mt-1 text-xs text-red-800">
          לא הצלחנו לפתוח. נסו שוב.
        </span>
      ) : null}
    </span>
  )
}
