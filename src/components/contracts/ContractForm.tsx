'use client'

/**
 * The public agreement form: steps, fields and the items table, all built from
 * the agreement's definition, then a summary and the signature. Tablet first —
 * an agent hands it across a desk. A draft stays on the device until signing.
 */
import { useEffect, useRef, useState } from 'react'
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  FileText,
  Gift,
  Landmark,
  LoaderCircle,
  Package,
  PenLine,
  Pencil,
  Plus,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { AfterSign, type AfterSignInfo } from '@/components/contracts/AfterSign'
import { SignaturePad } from '@/components/signer/SignaturePad'
import {
  BANKS,
  LETTERS,
  byRole,
  emptyValues,
  fill,
  itemCells,
  itemDiscount,
  itemsOf,
  newItem,
  type ContractDefinition,
  type ContractValues,
  type FieldDef,
  type ItemRow,
  type ItemsDef,
  type StepIcon,
} from '@/lib/contracts/definition'
import { AGENT_KEY, ITEMS_KEY, fieldError, stepErrors } from '@/lib/contracts/validate'

type Agent = { id: string; name: string }
type Draft = {
  values: ContractValues
  items: ItemRow[]
  agentId: string | null
}
/** A private link: everything is filled in, and only these steps (by index) are the signer's to change. */
export type InviteMode = { token: string; values: ContractValues; items: ItemRow[]; editableSteps: number[] }
type Signed = {
  token: string
  agentKey: string
  businessName: string
  contactName: string
  mobile: string
  agentName: string | null
}

const ICONS: Record<StepIcon, LucideIcon> = {
  business: Building2,
  items: Package,
  bank: Landmark,
  details: ClipboardList,
}

const META: Partial<
  Record<
    FieldDef['type'],
    {
      type?: string
      mode?: 'numeric' | 'email' | 'tel'
      ltr?: boolean
      auto?: string
    }
  >
> = {
  taxId: { mode: 'numeric', ltr: true },
  mobile: { type: 'tel', mode: 'tel', ltr: true, auto: 'tel' },
  email: { type: 'email', mode: 'email', ltr: true, auto: 'email' },
  digits: { mode: 'numeric', ltr: true },
}

const initials = (name: string) =>
  name
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
const bankName = (n: string) => BANKS.find((b) => b.n === n)?.name ?? ''

function emptyDraft(def: ContractDefinition): Draft {
  const items = itemsOf(def)
  return {
    values: emptyValues(def),
    items: items ? [newItem(items)] : [],
    agentId: null,
  }
}

// ---------------------------------------------------------------------------

export type Ctx = {
  draft: Draft
  errors: Record<string, string>
  touched: Record<string, boolean>
  set: (key: string, value: string) => void
  touch: (key: string) => void
}

function Message({ id, error, hint }: { id: string; error: string | null; hint?: string }) {
  return (
    <div id={id} className={error ? 'sa-err' : 'sa-help'} role={error ? 'alert' : undefined}>
      {error ? (
        <>
          <CircleAlert size={14} aria-hidden /> {error}
        </>
      ) : (
        (hint ?? '')
      )}
    </div>
  )
}

export function Field({ c, f }: { c: Ctx; f: FieldDef }) {
  const value = c.draft.values[f.key] ?? ''
  const err = c.errors[f.key] ?? (c.touched[f.key] ? fieldError(f, value) : null)
  const id = `f-${f.key}`
  const m = META[f.type] ?? {}
  const label = (
    <label htmlFor={id}>
      {f.label}
      {f.required ? (
        <span className="req" aria-hidden>
          *
        </span>
      ) : (
        <span className="opt"> (לא חובה)</span>
      )}
    </label>
  )

  if (f.type === 'choice') {
    const options = f.options ?? []
    const custom = f.allowOther && !options.includes(value)
    return (
      <fieldset className="sa-group" style={{ marginBottom: 0 }}>
        <legend>{f.label}</legend>
        <div className="sa-seg" role="radiogroup" aria-label={f.label}>
          {options.map((o) => (
            <button key={o} type="button" role="radio" aria-checked={value === o} className={value === o ? 'on' : ''} onClick={() => c.set(f.key, o)}>
              {o}
            </button>
          ))}
          {f.allowOther && (
            <button type="button" role="radio" aria-checked={custom} className={custom ? 'on' : ''} onClick={() => !custom && c.set(f.key, '')}>
              אחר
            </button>
          )}
        </div>
        {custom && (
          <input
            id={id}
            className={`sa-input ${err ? 'bad' : ''}`}
            style={{ marginTop: 12, maxWidth: 320 }}
            aria-label={`${f.label}: אחר`}
            aria-invalid={!!err}
            value={value}
            placeholder={f.placeholder}
            onChange={(e) => c.set(f.key, e.target.value)}
            autoFocus
          />
        )}
        <Message id={`${id}-msg`} error={err} hint={f.hint} />
      </fieldset>
    )
  }

  if (f.type === 'bank') {
    return (
      <div className="sa-field">
        {label}
        <select
          id={id}
          className={`sa-input ${err ? 'bad' : ''}`}
          aria-invalid={!!err}
          aria-describedby={`${id}-msg`}
          value={value}
          onChange={(e) => c.set(f.key, e.target.value)}
          onBlur={() => c.touch(f.key)}
        >
          <option value="">בחירת בנק</option>
          {BANKS.map((b) => (
            <option key={b.n} value={b.n}>
              {b.name} ({b.n})
            </option>
          ))}
        </select>
        <Message id={`${id}-msg`} error={err} hint={f.hint} />
      </div>
    )
  }

  if (f.type === 'textarea') {
    return (
      <div className="sa-field" style={{ gridColumn: '1 / -1' }}>
        {label}
        <textarea
          id={id}
          className={`sa-input ${err ? 'bad' : ''}`}
          aria-invalid={!!err}
          aria-describedby={`${id}-msg`}
          value={value}
          placeholder={f.placeholder}
          onChange={(e) => c.set(f.key, e.target.value)}
          onBlur={() => c.touch(f.key)}
        />
        <Message id={`${id}-msg`} error={err} hint={f.hint} />
      </div>
    )
  }

  return (
    <div className="sa-field">
      {label}
      <input
        id={id}
        name={f.key}
        className={`sa-input ${m.ltr ? 'ltr' : ''} ${err ? 'bad' : ''}`}
        type={m.type ?? 'text'}
        inputMode={m.mode}
        autoComplete={m.auto ?? 'off'}
        placeholder={f.placeholder}
        aria-invalid={!!err}
        aria-describedby={`${id}-msg`}
        value={value}
        onChange={(e) => c.set(f.key, e.target.value)}
        onBlur={() => c.touch(f.key)}
      />
      <Message id={`${id}-msg`} error={err} hint={f.hint} />
    </div>
  )
}

function StepHead({ icon: Icon, title, sub }: { icon: LucideIcon; title: string; sub?: string }) {
  return (
    <div className="sa-stephead">
      <span className="sa-stepicon">
        <Icon size={22} aria-hidden />
      </span>
      <div>
        <h2 className="sa-h">{title}</h2>
        {sub && <p className="sa-sub">{sub}</p>}
      </div>
    </div>
  )
}

export function ItemsTable({
  c,
  items,
  setRow,
  addRow,
  removeRow,
}: {
  c: Ctx
  items: ItemsDef
  setRow: (id: string, p: Partial<ItemRow>) => void
  addRow: (k: ItemRow['kind']) => void
  removeRow: (id: string) => void
}) {
  const rows = c.draft.items
  const num = (v: string) => v.replace(/[^\d.]/g, '')
  const toggle = (r: ItemRow): Partial<ItemRow> | null => {
    const other = items.kinds.find((k) => k !== r.kind)
    if (!other) return null
    const fromDefault = r.name === (items.labels[r.kind].defaultName ?? '')
    return {
      kind: other,
      name: fromDefault ? (items.labels[other].defaultName ?? '') : r.name,
    }
  }
  return (
    <>
      {items.audience && <div className="sa-audience">{items.audience}</div>}
      <div className="sa-ptable" role="table" aria-label="השירותים והמוצרים">
        <div className="sa-pr head" role="row">
          {items.columns.map((h) => (
            <div key={h} role="columnheader">
              {h}
            </div>
          ))}
          <div aria-hidden />
        </div>
        {rows.map((r) => {
          const err = c.errors[r.id]
          const disc = itemDiscount(r)
          const next = toggle(r)
          const KindIcon = r.kind === 'discount' ? Gift : Package
          return (
            <div key={r.id} className={`sa-pr ${err ? 'bad' : ''}`} role="row">
              <div role="cell" className="c-name">
                <button type="button" className={`sa-kind k-${r.kind}`} title={next ? 'החלפת סוג השורה' : undefined} disabled={!next} onClick={() => next && setRow(r.id, next)}>
                  <KindIcon size={14} aria-hidden />
                  {items.labels[r.kind].label}
                </button>
                <input className="sa-cell" aria-label="שם" value={r.name} placeholder={items.labels[r.kind].placeholder ?? 'שם'} onChange={(e) => setRow(r.id, { name: e.target.value })} />
              </div>
              <div role="cell" className="c-det">
                <span className="m-lbl">{items.columns[1]}</span>
                <input className="sa-cell" aria-label={items.columns[1]} value={r.details} placeholder="לא חובה" onChange={(e) => setRow(r.id, { details: e.target.value })} />
              </div>
              {r.kind === 'discount' ? (
                <>
                  <div role="cell" className="c-list muted">
                    <span className="m-lbl">{items.columns[2]}</span>לפי שווי השובר
                  </div>
                  <div role="cell" className="c-net">
                    <span className="m-lbl">אחוז הנחה</span>
                    <div className="sa-affix">
                      <input
                        className="sa-cell ltr"
                        aria-label="אחוז הנחה"
                        inputMode="decimal"
                        value={r.discountPct}
                        placeholder="0"
                        onChange={(e) => setRow(r.id, { discountPct: num(e.target.value) })}
                      />
                      <span>%</span>
                    </div>
                    <div className="sa-note">הנחה משווי השובר</div>
                  </div>
                </>
              ) : (
                <>
                  <div role="cell" className="c-list">
                    <span className="m-lbl">{items.columns[2]}</span>
                    <div className="sa-affix">
                      <input
                        className="sa-cell ltr"
                        aria-label={items.columns[2]}
                        inputMode="decimal"
                        value={r.listPrice}
                        placeholder="0"
                        onChange={(e) => setRow(r.id, { listPrice: num(e.target.value) })}
                      />
                      <span>₪</span>
                    </div>
                  </div>
                  <div role="cell" className="c-net">
                    <span className="m-lbl">{items.columns[3]}</span>
                    <div className="sa-affix">
                      <input
                        className="sa-cell ltr"
                        aria-label={items.columns[3]}
                        inputMode="decimal"
                        value={r.netPrice}
                        placeholder="0"
                        onChange={(e) => setRow(r.id, { netPrice: num(e.target.value) })}
                      />
                      <span>₪</span>
                    </div>
                    {disc !== null && <div className="sa-note good">{disc}% הנחה מהמחירון</div>}
                  </div>
                </>
              )}
              <div role="cell" className="c-del">
                <button type="button" className="sa-icon" aria-label="מחיקת השורה" disabled={rows.length === 1} onClick={() => removeRow(r.id)}>
                  <Trash2 size={18} aria-hidden />
                </button>
              </div>
              {err && (
                <div className="sa-rowerr" role="alert">
                  <CircleAlert size={14} aria-hidden /> {err}
                </div>
              )}
            </div>
          )
        })}
        <div className="sa-addrow">
          {items.kinds.map((k) => (
            <button key={k} type="button" onClick={() => addRow(k)}>
              <Plus size={18} aria-hidden />
              {k === 'discount' ? <Gift size={16} aria-hidden /> : <Package size={16} aria-hidden />} {items.labels[k].add}
            </button>
          ))}
        </div>
      </div>
      {c.errors[ITEMS_KEY] && (
        <div className="sa-err" role="alert">
          <CircleAlert size={14} aria-hidden /> {c.errors[ITEMS_KEY]}
        </div>
      )}
      {items.note && <p className="sa-fine">{items.note}</p>}
    </>
  )
}

function AgreementText({ def, values }: { def: ContractDefinition; values: ContractValues }) {
  let n = 0
  return (
    <div className="sa-terms">
      {def.document.map((b, i) => {
        switch (b.type) {
          case 'paragraph':
            return <p key={i}>{fill(b.text, values).replace(/\*\*/g, '')}</p>
          case 'heading':
            return <h4 key={i}>{fill(b.text, values)}</h4>
          case 'items':
            n++
            return (
              <h4 key={i}>
                {n}. {fill(b.title, values)} (הטבלה שמילאתם)
              </h4>
            )
          case 'clause':
            n++
            return (
              <div key={i}>
                <h4>
                  {n}. {fill(b.title, values)}
                </h4>
                {b.items.map((t, j) => (
                  <p key={j}>
                    {b.lettered ? `${LETTERS[j] ?? j + 1}. ` : ''}
                    {fill(t, values)}
                  </p>
                ))}
              </div>
            )
          default:
            return null
        }
      })}
    </div>
  )
}

function shown(f: FieldDef, value: string) {
  if (f.type === 'bank') return value ? `${bankName(value)} (${value})` : ''
  return value
}

function Summary({ def, c, agents, goTo, canEdit }: { def: ContractDefinition; c: Ctx; agents: Agent[]; goTo: (s: number) => void; canEdit: (s: number) => boolean }) {
  const [openTerms, setOpenTerms] = useState(false)
  const items = itemsOf(def)
  const agent = agents.find((a) => a.id === c.draft.agentId)?.name
  return (
    <>
      <div className="sa-sumgrid">
        {/* Field cards side by side, the items table full width below them. */}
        {def.steps
          .map((step, i) => ({
            step,
            i,
            hasItems: step.sections.some((s) => s.kind === 'items'),
          }))
          .sort((a, b) => Number(a.hasItems) - Number(b.hasItems))
          .map(({ step, i, hasItems }) => {
            const fields = step.sections.flatMap((s) => (s.kind === 'fields' ? s.fields : []))
            return (
              <section key={step.id} className="sa-sumcard" style={hasItems ? { gridColumn: '1 / -1' } : undefined}>
                <header>
                  <h3>{step.title}</h3>
                  {canEdit(i) && (
                    <button type="button" className="sa-edit" onClick={() => goTo(i)}>
                      <Pencil size={14} aria-hidden /> עריכה
                    </button>
                  )}
                </header>
                {hasItems && items && (
                  <table className="sa-rtable">
                    <thead>
                      <tr>
                        {items.columns.map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {c.draft.items.map((r) => (
                        <tr key={r.id}>
                          {itemCells(r, items).map((v, j) => (
                            <td key={j}>{v || '—'}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <dl style={hasItems ? { marginTop: 12 } : undefined}>
                  {i === 0 && def.askAgent && (
                    <>
                      <dt>מחתים</dt>
                      <dd>{agent ?? '—'}</dd>
                    </>
                  )}
                  {fields
                    .filter((f) => (c.draft.values[f.key] ?? '').trim())
                    .map((f) => (
                      <div key={f.key} style={{ display: 'contents' }}>
                        <dt>{f.label}</dt>
                        <dd className={META[f.type]?.ltr ? 'ltr' : undefined}>{shown(f, c.draft.values[f.key])}</dd>
                      </div>
                    ))}
                </dl>
              </section>
            )
          })}
      </div>

      <section className="sa-sumcard">
        <header>
          <h3>
            <FileText size={16} aria-hidden style={{ verticalAlign: '-3px', marginInlineEnd: 6 }} />
            נוסח ההסכם
          </h3>
        </header>
        {openTerms ? (
          <AgreementText def={def} values={c.draft.values} />
        ) : (
          def.sign.termsSummary && (
            <p className="sa-help" style={{ margin: 0 }}>
              {def.sign.termsSummary}
            </p>
          )
        )}
        <button type="button" className="sa-link" style={{ marginTop: 10 }} onClick={() => setOpenTerms(!openTerms)}>
          {openTerms ? 'הסתרת הנוסח' : 'קריאת ההסכם המלא'}
        </button>
      </section>
    </>
  )
}

// ---------------------------------------------------------------------------

function Done({ def, signed, onAgain, own }: { def: ContractDefinition; signed: Signed; onAgain: () => void; own: boolean }) {
  const info: AfterSignInfo = {
    title: def.title,
    businessName: signed.businessName,
    contactName: signed.contactName,
    mobile: signed.mobile,
    link: `${window.location.origin}/c/signed/${signed.token}`,
    pdfHref: `/api/public/contracts/signed/${signed.token}/pdf`,
    fileName: `${def.title} - ${signed.businessName}.pdf`,
  }
  // The supplier signed their own link: a thank-you and their copy, none of the agent's tools.
  if (own) {
    return (
      <div className="sa-wrap">
        <div className="sa-card sa-done">
          <div className="ic">
            <Check size={40} strokeWidth={3} aria-hidden />
          </div>
          <h2 className="sa-h">תודה, ההסכם נחתם</h2>
          <p className="sa-sub" style={{ margin: 0 }}>
            העותק החתום נשלח אליכם במייל וב-SMS. אפשר גם להוריד אותו כאן.
          </p>
          <div style={{ marginTop: 22 }}>
            <a className="sa-btn" href={`${info.pdfHref}?download=1`}>
              הורדת ההסכם החתום
            </a>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="sa-wrap">
      <div className="sa-card sa-done">
        <div className="ic">
          <Check size={40} strokeWidth={3} aria-hidden />
        </div>
        <h2 className="sa-h">ההסכם נחתם בהצלחה</h2>
        <p className="sa-sub" style={{ margin: 0 }}>
          {signed.businessName}
          {signed.agentName ? ` · הוחתם על ידי ${signed.agentName}` : ''}
        </p>
        <AfterSign endpoint={`/api/public/contracts/signed/${signed.token}/actions`} credential={{ key: signed.agentKey }} info={info} />
      </div>
      <div style={{ textAlign: 'center', marginTop: 26 }}>
        <button type="button" className="sa-btn ghost" onClick={onAgain}>
          החתמה נוספת
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------

export function ContractForm({ slug, definition: def, agents, logo, invite, preview }: { slug: string; definition: ContractDefinition; agents: Agent[]; logo: string | null; invite?: InviteMode; /** The editor's try-out: nothing is kept on the device and nothing is signed. */ preview?: boolean }) {
  const draftKey = `contract-draft:${slug}`
  const itemsDef = itemsOf(def)
  // The steps shown, as indexes into the definition: all of them, or only the signer's own on a private link.
  const order = invite ? invite.editableSteps : def.steps.map((_, i) => i)
  const signStep = order.length
  const titles = [...order.map((i) => def.steps[i].title), def.sign.title]
  const initial = (): Draft => (invite ? { values: { ...emptyValues(def), ...invite.values }, items: invite.items, agentId: null } : emptyDraft(def))

  const [draft, setDraft] = useState<Draft>(initial)
  const [step, setStep] = useState(0)
  const [maxStep, setMaxStep] = useState(0)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [sig, setSig] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [signing, setSigning] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [signed, setSigned] = useState<Signed | null>(null)
  const [restored, setRestored] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const dirty = useRef(false)

  // A tablet passed around a meeting loses nothing on a reload.
  useEffect(() => {
    const raw = preview ? null : localStorage.getItem(draftKey)
    if (!raw) return
    try {
      const saved = JSON.parse(raw) as Draft
      if (saved && typeof saved.values === 'object' && Array.isArray(saved.items)) {
        let next: Draft
        if (invite) {
          // Only the signer's own fields come back from the device; the rest is what XTRA set.
          const mine = [...invite.editableSteps.flatMap((i) => def.steps[i].sections.flatMap((x) => (x.kind === 'fields' ? x.fields : []))), def.sign.signer].map((f) => f.key)
          const kept = Object.fromEntries(mine.filter((k) => typeof saved.values[k] === 'string').map((k) => [k, saved.values[k]]))
          next = { values: { ...emptyValues(def), ...invite.values, ...kept }, items: invite.items, agentId: null }
        } else {
          next = { values: { ...emptyValues(def), ...saved.values }, items: saved.items, agentId: agents.some((a) => a.id === saved.agentId) ? saved.agentId : null }
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the device's draft once, after hydration
        setDraft(next)
        setRestored(true)
      }
    } catch {}
  }, [draftKey, def, agents, invite, preview])
  useEffect(() => {
    if (!preview && !signed && dirty.current) localStorage.setItem(draftKey, JSON.stringify(draft))
  }, [draft, signed, draftKey, preview])

  const edit = (fn: (d: Draft) => Draft) => {
    dirty.current = true
    setDraft(fn)
  }
  const clearErr = (k: string) =>
    setErrors((e) => {
      if (!(k in e)) return e
      const n = { ...e }
      delete n[k]
      return n
    })
  const c: Ctx = {
    draft,
    errors,
    touched,
    set: (k, v) => {
      edit((d) => ({ ...d, values: { ...d.values, [k]: v } }))
      clearErr(k)
    },
    touch: (k) => setTouched((t) => ({ ...t, [k]: true })),
  }
  const setAgent = (id: string) => {
    edit((d) => ({ ...d, agentId: id }))
    clearErr(AGENT_KEY)
  }
  const setRow = (id: string, p: Partial<ItemRow>) => {
    edit((d) => ({
      ...d,
      items: d.items.map((r) => (r.id === id ? { ...r, ...p } : r)),
    }))
    clearErr(id)
  }
  const addRow = (kind: ItemRow['kind']) => {
    if (!itemsDef) return
    edit((d) => ({ ...d, items: [...d.items, newItem(itemsDef, kind)] }))
    clearErr(ITEMS_KEY)
  }
  const removeRow = (id: string) => edit((d) => ({ ...d, items: d.items.filter((r) => r.id !== id) }))

  const focusFirstError = (errs: Record<string, string>) => {
    requestAnimationFrame(() => {
      const el = cardRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], .sa-pr.bad input') ?? cardRef.current?.querySelector<HTMLElement>('.sa-err, .sa-rowerr')
      if (el?.matches('input, select, textarea, button')) el.focus()
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
    return Object.keys(errs).length === 0
  }
  const goTo = (s: number) => {
    setStep(s)
    setErrors({})
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const next = () => {
    const errs = stepErrors(def, order[step], draft.values, draft.items, draft.agentId)
    setErrors(errs)
    if (!focusFirstError(errs)) return
    const n = step + 1
    setMaxStep((m) => Math.max(m, n))
    goTo(n)
  }

  const sign = async () => {
    for (let s = 0; s < signStep; s++) {
      const errs = stepErrors(def, order[s], draft.values, draft.items, draft.agentId)
      if (Object.keys(errs).length) {
        goTo(s)
        setErrors(errs)
        focusFirstError(errs)
        return
      }
    }
    const errs: Record<string, string> = {}
    const signerErr = fieldError(def.sign.signer, draft.values[def.sign.signer.key] ?? '')
    if (signerErr) errs[def.sign.signer.key] = signerErr
    if (!sig) errs._signature = 'חסרה חתימה: חתמו באצבע בתוך המסגרת'
    if (!agreed) errs._agreed = 'יש לאשר שקראתם את ההסכם'
    setErrors(errs)
    if (!focusFirstError(errs)) return
    if (preview) {
      setFailure('זו תצוגה מקדימה: בטופס האמיתי ההסכם נחתם ונשמר כאן.')
      return
    }

    setSigning(true)
    setFailure(null)
    try {
      const res = await fetch(invite ? `/api/public/contracts/invites/${invite.token}/sign` : `/api/public/contracts/${slug}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values: draft.values,
          items: draft.items,
          agentId: draft.agentId,
          signature: sig,
          agreed,
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        token?: string
        agentKey?: string
        step?: number
        errors?: Record<string, string>
        error?: { message?: string }
      } | null
      if (res.ok && body?.token && (invite || body.agentKey)) {
        localStorage.removeItem(draftKey)
        dirty.current = false
        setSigned({
          token: body.token,
          agentKey: body.agentKey ?? '',
          businessName: byRole(def, draft.values, 'businessName'),
          contactName: byRole(def, draft.values, 'contactName'),
          mobile: byRole(def, draft.values, 'mobile'),
          agentName: agents.find((a) => a.id === draft.agentId)?.name ?? null,
        })
        window.scrollTo({ top: 0 })
        return
      }
      if (res.status === 422 && body?.errors) {
        const s = typeof body.step === 'number' && body.step < def.steps.length ? order.indexOf(body.step) : signStep
        if (s < 0) {
          // Something is missing in a part only XTRA fills.
          setFailure('חסר פרט בהסכם שרק XTRA יכולה להשלים. פנו לאיש הקשר שלכם ב-XTRA.')
          return
        }
        if (s !== step) goTo(s)
        setErrors(body.errors)
        focusFirstError(body.errors)
        return
      }
      setFailure(body?.error?.message ?? 'החתימה לא נשמרה. נסו שוב.')
    } catch {
      setFailure('אין חיבור לאינטרנט. הטופס נשמר במכשיר — נסו שוב כשהחיבור יחזור.')
    } finally {
      setSigning(false)
    }
  }

  const reset = () => {
    dirty.current = false
    localStorage.removeItem(draftKey)
    setDraft(initial())
    setStep(0)
    setMaxStep(0)
    setErrors({})
    setTouched({})
    setSig(null)
    setAgreed(false)
    setSigned(null)
    setRestored(false)
    setFailure(null)
  }

  const current = step < signStep ? def.steps[order[step]] : undefined

  return (
    <div className="sa" dir="rtl">
      <header className="sa-top">
        {/* eslint-disable-next-line @next/next/no-img-element -- a 40px logo; the optimizer adds nothing */}
        {logo && <img src={logo} alt="" />}
        <div className="sa-toptitle">
          <div className="t">{def.title}</div>
          {def.subtitle && <div className="s">{def.subtitle}</div>}
        </div>
      </header>

      {signed ? (
        <Done def={def} signed={signed} onAgain={reset} own={Boolean(invite)} />
      ) : (
        <>
          <nav className="sa-stepper" aria-label="שלבים">
            <ol>
              {titles.map((t, i) => {
                const state = i < step ? 'done' : i === step ? 'cur' : ''
                const can = i <= maxStep && i !== step
                return (
                  <li key={t + i} className={state}>
                    <button type="button" disabled={!can} aria-current={i === step ? 'step' : undefined} onClick={() => can && goTo(i)}>
                      <span className="dot">{i < step ? <Check size={16} strokeWidth={3} aria-hidden /> : i + 1}</span>
                      <span className="lbl">{t}</span>
                    </button>
                  </li>
                )
              })}
            </ol>
            <div className="sa-stepcount">
              שלב {step + 1} מתוך {titles.length}
            </div>
          </nav>

          <main className="sa-wrap">
            {restored && step === 0 && (
              <div className="sa-banner">
                <span>המשכנו מהטיוטה שנשמרה במכשיר.</span>
                <button type="button" className="sa-link" onClick={reset}>
                  התחלה מחדש
                </button>
              </div>
            )}
            {preview && (
              <div className="sa-banner">
                <span>תצוגה מקדימה של הטופס. אפשר למלא ולעבור בין השלבים; שום דבר לא נשמר ולא נחתם.</span>
              </div>
            )}
            {invite && step === 0 && !restored && (
              <div className="sa-banner">
                <span>מילאנו את הפרטים לפי מה שיש אצלנו. בדקו אותם, תקנו אם צריך, והמשיכו לחתימה.</span>
              </div>
            )}
            <div ref={cardRef} key={step} className="sa-card sa-enter">
              {current ? (
                <>
                  <StepHead icon={ICONS[current.icon] ?? ClipboardList} title={current.title} sub={current.subtitle} />
                  {order[step] === 0 && def.askAgent && (
                    <fieldset className="sa-group">
                      <legend>מי מחתים?</legend>
                      {agents.length === 0 ? (
                        <p className="sa-help">עדיין לא הוגדרו סוכנים. מוסיפים אותם ב-XTRA Sign, במסך ההסכמים.</p>
                      ) : (
                        <div className="sa-agents" role="radiogroup" aria-label="סוכן">
                          {agents.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              role="radio"
                              aria-checked={draft.agentId === a.id}
                              className={`sa-agent ${draft.agentId === a.id ? 'on' : ''}`}
                              onClick={() => setAgent(a.id)}
                            >
                              <span className="av">{initials(a.name)}</span>
                              <span>{a.name}</span>
                              {draft.agentId === a.id && <Check size={18} className="ck" aria-hidden />}
                            </button>
                          ))}
                        </div>
                      )}
                      {errors[AGENT_KEY] && (
                        <div className="sa-err" role="alert">
                          <CircleAlert size={14} aria-hidden /> {errors[AGENT_KEY]}
                        </div>
                      )}
                    </fieldset>
                  )}
                  {current.sections.map((s, i) =>
                    s.kind === 'items' ? (
                      <ItemsTable key={i} c={c} items={s.items} setRow={setRow} addRow={addRow} removeRow={removeRow} />
                    ) : (
                      <fieldset key={i} className="sa-group" style={i > 0 && current.sections[i - 1].kind === 'items' ? { marginTop: 26 } : undefined}>
                        {s.title && !(s.fields.length === 1 && s.fields[0].type === 'choice') && <legend>{s.title}</legend>}
                        <div className={`sa-grid ${s.columns === 3 ? 'three' : s.columns === 2 ? 'two' : ''}`}>
                          {s.fields.map((f) => (
                            <Field key={f.key} c={c} f={f} />
                          ))}
                        </div>
                      </fieldset>
                    ),
                  )}
                </>
              ) : (
                <>
                  <StepHead icon={PenLine} title={def.sign.title} sub={def.sign.subtitle} />
                  <Summary def={def} c={c} agents={agents} goTo={(i) => goTo(order.indexOf(i))} canEdit={(i) => order.includes(i)} />
                  <section className="sa-sumcard sign">
                    <header>
                      <h3>חתימה</h3>
                    </header>
                    <div className="sa-grid two">
                      <Field c={c} f={def.sign.signer} />
                    </div>
                    <div className="sa-padwrap">
                      <SignaturePad
                        onChange={(s) => {
                          setSig(s)
                          if (s) clearErr('_signature')
                        }}
                        className="sa-pad"
                        label="חתימה"
                        clearLabel="ניקוי וחתימה מחדש"
                      />
                    </div>
                    {errors._signature && (
                      <div className="sa-err" role="alert">
                        <CircleAlert size={14} aria-hidden /> {errors._signature}
                      </div>
                    )}
                    <label className="sa-check">
                      <input
                        type="checkbox"
                        checked={agreed}
                        onChange={(e) => {
                          setAgreed(e.target.checked)
                          clearErr('_agreed')
                        }}
                      />
                      <span>{fill(def.sign.consent, draft.values) || def.sign.consent}</span>
                    </label>
                    {errors._agreed && (
                      <div className="sa-err" role="alert">
                        <CircleAlert size={14} aria-hidden /> {errors._agreed}
                      </div>
                    )}
                    {failure && (
                      <div className="sa-err" role="alert">
                        <CircleAlert size={14} aria-hidden /> {failure}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          </main>

          <footer className="sa-bar">
            <div className="sa-bar-in">
              {step > 0 ? (
                <button type="button" className="sa-btn ghost" onClick={() => goTo(step - 1)}>
                  <ChevronRight size={20} aria-hidden /> חזרה
                </button>
              ) : (
                <span />
              )}
              {step < signStep ? (
                <button type="button" className="sa-btn" onClick={next}>
                  המשך: {titles[step + 1]} <ChevronLeft size={20} aria-hidden />
                </button>
              ) : (
                <button type="button" className="sa-btn" onClick={sign} disabled={signing}>
                  {signing ? (
                    <>
                      <LoaderCircle size={20} className="spin" aria-hidden /> חותמים…
                    </>
                  ) : (
                    <>
                      <PenLine size={20} aria-hidden /> חתימה על ההסכם
                    </>
                  )}
                </button>
              )}
            </div>
          </footer>
        </>
      )}
    </div>
  )
}
