'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

/**
 * The date picker of the customer's operations form, in XTRA's look.
 *
 * Not the browser's own: that one cannot be styled, opens in English on most
 * machines and starts the week on Monday on some. This one is Hebrew, starts
 * on Sunday, refuses past days, is a popover on a desktop and a sheet from the
 * bottom on a phone (the CSS decides), and works from the keyboard alone.
 */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parse = (value: string) => new Date(`${value}T00:00:00`)
const MONTH = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', month: 'long', year: 'numeric' })
const LONG = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const WEEK = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳']
// Right-to-left: the left arrow moves forward in time.
const STEP: Record<string, number> = { ArrowLeft: 1, ArrowRight: -1, ArrowDown: 7, ArrowUp: -7 }

export function DatePicker({ id, value, onChange, invalid, describedBy }: { id: string; value: string; onChange: (value: string) => void; invalid?: boolean; describedBy?: string }) {
  const today = useMemo(() => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    return d
  }, [])
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1))
  const [focusDay, setFocusDay] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const grid = useRef<HTMLDivElement>(null)

  const show = () => {
    const start = value ? parse(value) : today
    setView(new Date(start.getFullYear(), start.getMonth(), 1))
    setFocusDay(iso(start < today ? today : start))
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  const pick = (day: string) => {
    onChange(day)
    close()
  }

  // Focus follows the day the keyboard is on, across month changes too.
  useEffect(() => {
    if (!open) return
    const target = grid.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
    target?.focus()
  }, [open, view, focusDay])

  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  const year = view.getFullYear()
  const month = view.getMonth()
  const days = Array.from({ length: new Date(year, month + 1, 0).getDate() }, (_, i) => new Date(year, month, i + 1))
  const firstSelectable = days.find((d) => d >= today)
  const tabStop = focusDay && days.some((d) => iso(d) === focusDay && d >= today) ? focusDay : value && days.some((d) => iso(d) === value && d >= today) ? value : firstSelectable ? iso(firstSelectable) : null
  const atFirstMonth = year === today.getFullYear() && month === today.getMonth()

  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      return
    }
    const step = STEP[event.key]
    const current = (event.target as HTMLElement).dataset.day
    if (!step || !current) return
    event.preventDefault()
    const next = parse(current)
    next.setDate(next.getDate() + step)
    if (next < today) return
    setFocusDay(iso(next))
    setView(new Date(next.getFullYear(), next.getMonth(), 1))
  }

  return (
    <div className="xo-dp" ref={root}>
      <button
        ref={button}
        id={id}
        type="button"
        className="xo-in xo-dp-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onClick={() => (open ? close() : show())}
      >
        <span className={value ? undefined : 'xo-dp-ph'}>{value ? LONG.format(parse(value)) : 'בחירת תאריך'}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
      </button>
      {open ? (
        <>
          <div className="xo-dp-back" onClick={close} />
          <div className="xo-dp-pop" role="dialog" aria-label="בחירת תאריך" onKeyDown={onKey}>
            <div className="xo-dp-head">
              <button type="button" className="xo-dp-nav" aria-label="החודש הקודם" disabled={atFirstMonth} onClick={() => { setFocusDay(null); setView(new Date(year, month - 1, 1)) }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
              </button>
              <div className="xo-dp-title" aria-live="polite">{MONTH.format(view)}</div>
              <button type="button" className="xo-dp-nav" aria-label="החודש הבא" onClick={() => { setFocusDay(null); setView(new Date(year, month + 1, 1)) }}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              </button>
            </div>
            <div className="xo-dp-week" aria-hidden="true">{WEEK.map((d) => <span key={d}>{d}</span>)}</div>
            <div className="xo-dp-grid" ref={grid}>
              {Array.from({ length: view.getDay() }, (_, i) => <span key={`pad-${i}`} />)}
              {days.map((d) => {
                const day = iso(d)
                return (
                  <button
                    key={day}
                    type="button"
                    data-day={day}
                    disabled={d < today}
                    tabIndex={day === tabStop ? 0 : -1}
                    aria-label={LONG.format(d)}
                    aria-pressed={day === value}
                    className={day === iso(today) ? 'xo-today' : undefined}
                    onClick={() => pick(day)}
                  >
                    {d.getDate()}
                  </button>
                )
              })}
            </div>
            <div className="xo-dp-foot">
              <button type="button" onClick={() => pick(iso(today))}>היום</button>
              <button type="button" onClick={close}>סגירה</button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
