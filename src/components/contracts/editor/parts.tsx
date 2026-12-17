'use client'

import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import { useRef, type FocusEvent, type ReactNode } from 'react'
import type { ContractDefinition } from '@/lib/contracts/definition'

/** Change the agreement in place; the editor keeps the copy. Only positions are captured, never an old agreement. */
export type Update = (change: (def: ContractDefinition) => void) => void

export const inputCls = 'min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-base text-fg outline-none focus:border-brand'
export const areaCls = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-base leading-relaxed text-fg outline-none focus:border-brand'
export const ghostBtn = 'inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-fg transition hover:border-brand disabled:opacity-50'

type TextTarget = HTMLInputElement | HTMLTextAreaElement
export type Bind = (set: (value: string) => void) => { onFocus: (event: FocusEvent<TextTarget>) => void }

/**
 * "Click into a text, then click a field": remembers the last text box that
 * had the cursor and writes `{{key}}` where the cursor was.
 */
export function useInsertTarget(): { bind: Bind; insert: (key: string) => boolean } {
  const target = useRef<{ el: TextTarget; set: (value: string) => void } | null>(null)
  return {
    bind: (set) => ({ onFocus: (event) => (target.current = { el: event.currentTarget, set }) }),
    insert: (key) => {
      const t = target.current
      if (!t || !t.el.isConnected) return false
      const start = t.el.selectionStart ?? t.el.value.length
      const end = t.el.selectionEnd ?? start
      const token = `{{${key}}}`
      t.set(t.el.value.slice(0, start) + token + t.el.value.slice(end))
      requestAnimationFrame(() => {
        t.el.focus()
        t.el.setSelectionRange(start + token.length, start + token.length)
      })
      return true
    },
  }
}

export function Labeled({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-sm ${className}`}>
      <span className="mb-1 block font-medium text-fg">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs leading-relaxed text-muted">{hint}</span> : null}
    </label>
  )
}

type InputProps = { label: string; value: string; onChange: (value: string) => void; hint?: string; placeholder?: string; className?: string; focus?: ReturnType<Bind> }

export function TextIn({ label, value, onChange, hint, placeholder, className, focus }: InputProps) {
  return (
    <Labeled label={label} hint={hint} className={className}>
      <input className={inputCls} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...focus} />
    </Labeled>
  )
}

export function AreaIn({ label, value, onChange, hint, placeholder, className, focus, rows = 3 }: InputProps & { rows?: number }) {
  return (
    <Labeled label={label} hint={hint} className={className}>
      <textarea className={areaCls} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...focus} />
    </Labeled>
  )
}

const iconBtn = 'inline-flex size-11 items-center justify-center rounded-lg text-muted transition hover:bg-bg hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent'

/** Up, down and delete for one thing in a list. `what` names it for screen readers ("השדה שם העסק"). */
export function RowTools({ what, onUp, onDown, onDelete }: { what: string; onUp?: () => void; onDown?: () => void; onDelete?: () => void }) {
  return (
    <span className="inline-flex shrink-0 items-center">
      <button type="button" className={iconBtn} disabled={!onUp} onClick={onUp} aria-label={`העלאת ${what}`} title="למעלה">
        <ChevronUp size={18} aria-hidden />
      </button>
      <button type="button" className={iconBtn} disabled={!onDown} onClick={onDown} aria-label={`הורדת ${what}`} title="למטה">
        <ChevronDown size={18} aria-hidden />
      </button>
      <button type="button" className={`${iconBtn} hover:!text-red-700`} disabled={!onDelete} onClick={onDelete} aria-label={`מחיקת ${what}`} title="מחיקה">
        <Trash2 size={18} aria-hidden />
      </button>
    </span>
  )
}

export function AddButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={`${ghostBtn} border-dashed text-brand`} onClick={onClick} disabled={disabled}>
      <Plus size={16} aria-hidden /> {children}
    </button>
  )
}

export function Panel({ title, sub, tools, children }: { title: ReactNode; sub?: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <div className="min-w-0 py-1">
          <h3 className="text-base font-semibold text-fg">{title}</h3>
          {sub ? <p className="text-xs text-muted">{sub}</p> : null}
        </div>
        {tools}
      </header>
      <div className="flex flex-col gap-4 p-4">{children}</div>
    </section>
  )
}

/** Swap two neighbours of a list in place. */
export function swap<T>(list: T[], i: number, j: number) {
  if (i < 0 || j < 0 || i >= list.length || j >= list.length) return
  ;[list[i], list[j]] = [list[j], list[i]]
}

/** The buttons that write a field into the text the cursor was last in. */
export function FieldChips({ fields, onPick }: { fields: Map<string, string>; onPick: (key: string) => void }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-bg p-3">
      <p className="text-sm font-medium text-fg">שילוב פרטים מהטופס בתוך הטקסט</p>
      <p className="mt-0.5 text-xs text-muted">לוחצים בתוך טקסט, במקום הרצוי, ואז על אחד הכפתורים. בטקסט יופיע סימון כמו ‎{'{{businessName}}'}‎, ובהסכם החתום יופיע במקומו מה שמולא.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {[...fields].map(([key, label]) => (
          <button key={key} type="button" className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3 text-sm text-fg hover:border-brand" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(key)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
