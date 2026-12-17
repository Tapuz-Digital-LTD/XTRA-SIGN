'use client'

import { ArrowRight, CircleAlert } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errorBox, errorText, primary, secondary, textLink } from '@/components/ops-forms/shared'
import type { ContractDefinition } from '@/lib/contracts/definition'
import { definitionProblems, normalizeDefinition } from '@/lib/contracts/definition-check'
import type { EditableForm } from '@/server/contracts/forms'
import { DocumentTab } from './DocumentTab'
import { GeneralTab } from './GeneralTab'
import { inputCls, type Update } from './parts'
import { SignTab } from './SignTab'
import { StepsTab } from './StepsTab'

const TABS = [
  { key: 'general', label: 'כללי' },
  { key: 'steps', label: 'שלבים ושדות' },
  { key: 'sign', label: 'חתימה' },
  { key: 'document', label: 'נוסח ההסכם' },
] as const
type Tab = (typeof TABS)[number]['key']
type Saved = { form: EditableForm }

/**
 * The agreement editor. Everything typed stays in the browser until "שמירה",
 * which keeps it as a draft; "פרסום" makes the draft the agreement people sign.
 */
export function FormEditor({ initial }: { initial: EditableForm }) {
  const [form, setForm] = useState(initial)
  const [def, setDef] = useState<ContractDefinition>(initial.definition)
  const [name, setName] = useState(initial.name)
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState<Tab>('general')
  const [busy, setBusy] = useState<'save' | 'publish' | 'discard' | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // What the server refused to publish; cleared by the next edit, when the live list below takes over.
  const [refused, setRefused] = useState<string[] | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef({ def, name })
  // Whatever sticks below the bar (the field buttons of the text tab) needs to know how tall the bar is right now.
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const measure = () => root.current?.style.setProperty('--editor-bar', `${el.offsetHeight}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    latest.current = { def, name }
  }, [def, name])

  const update: Update = (change) => {
    setDef((d) => {
      const next = structuredClone(d)
      change(next)
      return next
    })
    setDirty(true)
    setNotice(null)
    setRefused(null)
  }
  const problems = useMemo(() => definitionProblems(normalizeDefinition(def)), [def])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  /** Saves what is on the screen. Returns the saved agreement, or null with the reason shown. */
  const save = async (): Promise<EditableForm | null> => {
    const sent = latest.current
    const result = await api<Saved>(`/api/contracts/forms/${form.id}`, 'PATCH', { name: sent.name, definition: sent.def })
    if (!result.ok || !result.data?.form) {
      setFailure(errorText(result, 'השמירה לא הצליחה. נסו שוב.'))
      return null
    }
    setForm(result.data.form)
    // Typed while the save was on its way: still unsaved.
    if (latest.current.def === sent.def && latest.current.name === sent.name) setDirty(false)
    return result.data.form
  }

  const onSave = async () => {
    setBusy('save')
    setFailure(null)
    const saved = await save()
    if (saved) setNotice(saved.published ? (saved.hasDraft ? 'נשמר כטיוטה. ההסכם שבשימוש לא השתנה עד שתפרסמו.' : 'נשמר.') : 'נשמר. ההסכם עוד לא פעיל עד שתפרסמו.')
    setBusy(null)
  }

  // A new tab must open on the click itself, or the browser blocks it; it gets its address once the draft is saved.
  const openPreview = async (path: string) => {
    const tabWindow = window.open('', '_blank')
    setBusy('save')
    setFailure(null)
    const saved = dirty ? await save() : form
    setBusy(null)
    if (!saved) return tabWindow?.close()
    if (tabWindow) tabWindow.location.href = path
    else window.location.href = path
  }

  const onPublish = async () => {
    if (form.published && !window.confirm('לפרסם את השינויים? מעכשיו כל מי שיפתח את הקישור יחתום על הנוסח החדש. הסכמים שכבר נחתמו לא משתנים.')) return
    setBusy('publish')
    setFailure(null)
    setRefused(null)
    const saved = dirty || !form.published || form.hasDraft ? await save() : form
    if (saved) {
      const result = await api<Saved & { problems?: string[] }>(`/api/contracts/forms/${form.id}`, 'POST', { action: 'publish' })
      if (result.ok && result.data?.form) {
        setForm(result.data.form)
        setNotice(`פורסם. נוסח ${result.data.form.version} פעיל עכשיו.`)
      } else {
        setFailure(errorText(result, 'הפרסום לא הצליח. נסו שוב.'))
        setRefused(result.data?.problems ?? null)
      }
    }
    setBusy(null)
  }

  const onDiscard = async () => {
    if (!window.confirm('לבטל את כל השינויים שלא פורסמו ולחזור לנוסח הפעיל?')) return
    setBusy('discard')
    setFailure(null)
    const result = await api<Saved>(`/api/contracts/forms/${form.id}`, 'POST', { action: 'discard' })
    if (result.ok && result.data?.form) {
      setForm(result.data.form)
      setDef(result.data.form.definition)
      setName(result.data.form.name)
      setDirty(false)
      setNotice('חזרנו לנוסח הפעיל.')
    } else setFailure(errorText(result, 'הביטול לא הצליח. נסו שוב.'))
    setBusy(null)
  }

  const pending = dirty || form.hasDraft
  const status = !form.published ? { word: 'טיוטה, עוד לא פעיל', cls: 'bg-amber-50 text-amber-800' } : pending ? { word: `יש שינויים שלא פורסמו · פעיל: נוסח ${form.version}`, cls: 'bg-amber-50 text-amber-800' } : { word: `פעיל · נוסח ${form.version}`, cls: 'bg-emerald-50 text-emerald-800' }
  const shown = refused ?? problems

  return (
    <div ref={root}>
      <Link href="/contracts?tab=links" className={textLink}>
        <ArrowRight size={16} aria-hidden className="me-1" /> חזרה לסוגי ההסכמים
      </Link>

      <div ref={bar} className="sticky top-0 z-20 -mx-4 border-b border-line bg-bg/95 px-4 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-56 flex-1">
            <span className="sr-only">שם ההסכם ברשימות</span>
            <input
              className={`${inputCls} text-lg font-semibold`}
              value={name}
              maxLength={80}
              onChange={(e) => {
                setName(e.target.value)
                setDirty(true)
                setNotice(null)
              }}
              aria-label="שם ההסכם ברשימות"
            />
          </label>
          <span className={`inline-flex min-h-8 items-center rounded-full px-3 text-xs font-semibold ${status.cls}`}>{status.word}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={secondary} disabled={busy !== null} onClick={() => openPreview(`/contracts/forms/${form.id}/preview`)}>
              תצוגת הטופס
            </button>
            <button type="button" className={secondary} disabled={busy !== null} onClick={() => openPreview(`/api/contracts/forms/${form.id}/preview`)}>
              תצוגת PDF
            </button>
            <button type="button" className={secondary} disabled={busy !== null || !dirty} onClick={onSave}>
              {busy === 'save' ? 'שומר…' : dirty ? 'שמירה' : 'נשמר'}
            </button>
            <button type="button" className={primary} disabled={busy !== null || (form.published && !pending)} onClick={onPublish}>
              {busy === 'publish' ? 'מפרסם…' : form.published ? 'פרסום השינויים' : 'פרסום'}
            </button>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 text-sm" aria-live="polite">
          {notice ? <span className="text-emerald-700">{notice}</span> : null}
          {form.published && form.hasDraft ? (
            <button type="button" className={textLink} disabled={busy !== null} onClick={onDiscard}>
              ביטול השינויים שלא פורסמו
            </button>
          ) : null}
        </div>
      </div>

      {failure ? (
        <p role="alert" className={`${errorBox} mt-4`}>
          {failure}
        </p>
      ) : null}

      {shown.length ? (
        <section className="mt-4 rounded-[var(--radius-card)] border border-amber-200 bg-amber-50 p-4" aria-label="מה חסר לפני פרסום">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <CircleAlert size={16} aria-hidden /> לפני פרסום צריך לתקן {shown.length === 1 ? 'דבר אחד' : `${shown.length} דברים`}
          </h2>
          <ul className="mt-2 list-disc space-y-1 ps-6 text-sm text-amber-900">
            {shown.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-amber-800">אפשר לשמור גם כך ולהמשיך אחר כך.</p>
        </section>
      ) : null}

      <nav className="mt-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="חלקי ההסכם">
        {TABS.map((t) => (
          <button key={t.key} type="button" aria-current={tab === t.key ? 'page' : undefined} onClick={() => setTab(t.key)} className={`inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm transition ${tab === t.key ? 'border-brand font-semibold text-fg' : 'border-transparent text-muted hover:text-fg'}`}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="mt-5 pb-16">{tab === 'general' ? <GeneralTab def={def} update={update} /> : tab === 'steps' ? <StepsTab def={def} update={update} /> : tab === 'sign' ? <SignTab def={def} update={update} /> : <DocumentTab def={def} update={update} />}</div>
    </div>
  )
}
