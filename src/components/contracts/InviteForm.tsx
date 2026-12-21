'use client'

/**
 * The page behind a private link. A supplier first reads what was agreed on
 * the phone and the whole agreement, then completes their own details and
 * signs, all on one page. The staff member sees the same page, locked, before
 * it is sent (`preview`), so the two can never differ.
 */
import { useEffect, useRef, useState } from 'react'
import { Check, CircleAlert, LoaderCircle, PenLine } from 'lucide-react'
import { SignaturePad } from '@/components/signer/SignaturePad'
import { emptyValues, fill, type ContractDefinition, type ContractValues, type FieldDef, type ItemRow } from '@/lib/contracts/definition'
import { fieldError, stepErrors } from '@/lib/contracts/validate'
import { AgreementText, DealList } from './AgreementView'
import { Field, type Ctx } from './ContractForm'

type Props = {
  definition: ContractDefinition
  values: ContractValues
  items: ItemRow[]
  /** The steps the signer may change, by index. The others are what XTRA set. */
  editableSteps: number[]
  /** The staff member who sent it: whom to call when something is not as agreed. */
  sentBy: string | null
  logo: string | null
  /** The link's secret; null in the staff preview, where nothing can be typed or signed. */
  token: string | null
}

const PARTS = [
  { id: 'deal', label: 'סיכום' },
  { id: 'terms', label: 'ההסכם' },
  { id: 'details', label: 'הפרטים' },
  { id: 'sign', label: 'חתימה' },
] as const

const fieldsOf = (def: ContractDefinition, step: number): FieldDef[] => def.steps[step].sections.flatMap((s) => (s.kind === 'fields' ? s.fields : []))

/** The labels of the signer's own details that are missing or do not pass the check. */
export function openDetails(def: ContractDefinition, editableSteps: number[], values: ContractValues): string[] {
  return editableSteps.flatMap((i) => fieldsOf(def, i).filter((f) => fieldError(f, values[f.key] ?? '')).map((f) => f.label))
}

export function InviteForm({ definition: def, values: given, items, editableSteps, sentBy, logo, token }: Props) {
  const preview = token === null
  const draftKey = `contract-draft:i:${token?.slice(0, 12)}`
  const signer = def.sign.signer
  const [values, setValues] = useState<ContractValues>(() => ({ ...emptyValues(def), ...given }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [sig, setSig] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [signing, setSigning] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [signedToken, setSignedToken] = useState<string | null>(null)
  const [part, setPart] = useState<string>(PARTS[0].id)
  const root = useRef<HTMLDivElement>(null)
  const dirty = useRef(false)

  // What the signer already typed on this device comes back; only their own fields, the rest is what XTRA set.
  useEffect(() => {
    if (preview) return
    try {
      const saved = (JSON.parse(localStorage.getItem(draftKey) ?? 'null') as { values?: Record<string, unknown> } | null)?.values
      if (!saved) return
      const kept = [...editableSteps.flatMap((i) => fieldsOf(def, i)), signer].flatMap((f) => (typeof saved[f.key] === 'string' ? [[f.key, saved[f.key] as string]] : []))
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the device's draft once, after hydration
      setValues((v) => ({ ...v, ...Object.fromEntries(kept) }))
    } catch {}
  }, [preview, draftKey, def, editableSteps, signer])
  useEffect(() => {
    if (preview || signedToken || !dirty.current) return
    try {
      localStorage.setItem(draftKey, JSON.stringify({ values }))
    } catch {}
  }, [values, preview, signedToken, draftKey])

  // The part being read is the last one whose top passed the upper third of the screen; at the very end, the signature.
  useEffect(() => {
    if (preview) return
    const read = () => {
      const tops = [...(root.current?.querySelectorAll<HTMLElement>('[data-part]') ?? [])]
      if (!tops.length) return
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      const passed = atEnd ? tops : tops.filter((el) => el.getBoundingClientRect().top <= window.innerHeight / 3)
      setPart((passed.at(-1) ?? tops[0]).dataset.part!)
    }
    read()
    window.addEventListener('scroll', read, { passive: true })
    return () => window.removeEventListener('scroll', read)
  }, [preview, signedToken])

  const smooth = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
  const jump = (id: string) => root.current?.querySelector(`[data-part="${id}"]`)?.scrollIntoView({ behavior: smooth() })
  const clearErr = (k: string) => setErrors((e) => Object.fromEntries(Object.entries(e).filter(([key]) => key !== k)))
  const c: Ctx = {
    draft: { values, items, agentId: null },
    errors,
    touched,
    set: (k, v) => {
      dirty.current = true
      setValues((old) => ({ ...old, [k]: v }))
      clearErr(k)
    },
    touch: (k) => setTouched((t) => ({ ...t, [k]: true })),
  }

  const showErrors = (errs: Record<string, string>) => {
    setErrors(errs)
    requestAnimationFrame(() => {
      const el = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? root.current?.querySelector<HTMLElement>('.sa-err')
      if (el?.matches('input, select, textarea')) el.focus({ preventScroll: true })
      el?.scrollIntoView({ block: 'center', behavior: smooth() })
    })
  }

  async function sign() {
    const errs: Record<string, string> = Object.assign({}, ...editableSteps.map((i) => stepErrors(def, i, values, items, null)))
    const signerErr = fieldError(signer, values[signer.key] ?? '')
    if (signerErr) errs[signer.key] = signerErr
    if (!sig) errs._signature = 'חסרה חתימה: חתמו באצבע או בעכבר בתוך המסגרת'
    if (!agreed) errs._agreed = 'יש לאשר שקראתם את ההסכם'
    setFailure(null)
    if (Object.keys(errs).length) return showErrors(errs)
    setErrors({})
    setSigning(true)
    try {
      const res = await fetch(`/api/public/contracts/invites/${token}/sign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values, signature: sig, agreed }) })
      const body = (await res.json().catch(() => null)) as { token?: string; errors?: Record<string, string>; error?: { message?: string } } | null
      if (res.ok && body?.token) {
        try {
          localStorage.removeItem(draftKey)
        } catch {}
        setSignedToken(body.token)
        window.scrollTo({ top: 0 })
        return
      }
      if (res.status === 422 && body?.errors) {
        const mine = new Set([...editableSteps.flatMap((i) => fieldsOf(def, i)), signer].map((f) => f.key).concat('_signature', '_agreed'))
        if (Object.keys(body.errors).some((k) => mine.has(k))) return showErrors(body.errors)
        // Something is missing in a part only XTRA fills.
        return setFailure('חסר פרט בהסכם שרק XTRA יכולה להשלים. פנו לאיש הקשר שלכם ב-XTRA.')
      }
      setFailure(body?.error?.message ?? 'החתימה לא נשמרה. נסו שוב.')
    } catch {
      setFailure('אין חיבור לאינטרנט. הפרטים נשמרו במכשיר, נסו שוב כשהחיבור יחזור.')
    } finally {
      setSigning(false)
    }
  }

  const header = (
    <header className="sa-top">
      {/* eslint-disable-next-line @next/next/no-img-element -- a 40px logo; the optimizer adds nothing */}
      {logo && <img src={logo} alt="" />}
      <div className="sa-toptitle">
        {signedToken ? <div className="t">{def.title}</div> : <h1 className="t">{def.title}</h1>}
      </div>
    </header>
  )

  if (signedToken) {
    return (
      <div className="sa" dir="rtl">
        {header}
        <div className="sa-wrap">
          <div className="sa-card sa-done" role="status">
            <div className="ic">
              <Check size={40} strokeWidth={3} aria-hidden />
            </div>
            <h1 className="sa-h">תודה, ההסכם נחתם</h1>
            <p className="sa-sub">העותק החתום נשלח אליכם במייל וב-SMS. אפשר גם להוריד אותו כאן.</p>
            <div style={{ marginTop: 22 }}>
              <a className="sa-btn" href={`/api/public/contracts/signed/${signedToken}/pdf?download=1`}>
                הורדת ההסכם החתום
              </a>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const agreedFields = def.steps.flatMap((_, i) => (editableSteps.includes(i) ? [] : fieldsOf(def, i))).filter((f) => (values[f.key] ?? '').trim())
  const left = Object.keys(errors).length
  const parts = PARTS.filter((p) => (p.id === 'deal' ? items.length || agreedFields.length : p.id === 'details' ? editableSteps.length : true))

  return (
    <div ref={root} className={`sa sa-doc ${preview ? 'is-preview' : ''}`} dir="rtl">
      {!preview && (
        <>
          {header}
          <nav className="sa-docnav" aria-label="חלקי ההסכם">
            <div>
              {parts.map((p) => (
                <button key={p.id} type="button" aria-current={part === p.id ? 'true' : undefined} onClick={() => jump(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
          </nav>
        </>
      )}

      <main className="sa-sheet">
        {parts.some((p) => p.id === 'deal') && (
          <section className="sa-part" data-part="deal" aria-labelledby="part-deal">
            <header>
              <h2 id="part-deal">סיכום ההסכם</h2>
              <p>משהו לא נכון? דברו עם {sentBy ? `${sentBy} מ-XTRA` : 'איש הקשר שלכם ב-XTRA'} לפני החתימה.</p>
            </header>
            <div>
              <DealList def={def} items={items} fields={agreedFields} values={values} />
            </div>
          </section>
        )}

        <section className="sa-part" data-part="terms" aria-labelledby="part-terms">
          <header>
            <h2 id="part-terms">ההסכם המלא</h2>
            <p>זה הנוסח שיופיע בעותק החתום שתקבלו.</p>
          </header>
          <AgreementText def={def} values={values} itemsAt="הפירוט מופיע ב״סיכום ההסכם״ למעלה" />
        </section>

        {editableSteps.length > 0 && (
          <section className="sa-part" data-part="details" aria-labelledby="part-details">
            <header>
              <h2 id="part-details">הפרטים שלכם</h2>
              <p>מילאנו את מה שיש אצלנו. בדקו, תקנו והשלימו את מה שחסר.</p>
            </header>
            <div>
              {editableSteps.map((i) => (
                <fieldset key={def.steps[i].id} className="sa-mine" disabled={preview} aria-labelledby={`mine-${i}`}>
                  <h3 id={`mine-${i}`}>{def.steps[i].title}</h3>
                  {def.steps[i].subtitle && <p className="sa-help">{def.steps[i].subtitle}</p>}
                  {def.steps[i].sections.map((s, j) =>
                    s.kind === 'fields' ? (
                      <div key={j} className="sa-group">
                        <div className={`sa-grid ${s.columns ? 'two' : ''}`}>
                          {s.fields.map((f) => (
                            <Field key={f.key} c={c} f={f} />
                          ))}
                        </div>
                      </div>
                    ) : null,
                  )}
                </fieldset>
              ))}
            </div>
          </section>
        )}

        <section className="sa-part" data-part="sign" aria-labelledby="part-sign">
          <header>
            <h2 id="part-sign">חתימה</h2>
            <p>אחרי החתימה תקבלו את העותק החתום במייל וב-SMS.</p>
          </header>
          {preview ? (
            <div className="sa-padempty">כאן הספק יחתום</div>
          ) : (
            <div>
              <div className="sa-grid two">
                <Field c={c} f={signer} />
              </div>
              <div className="sa-padwrap">
                <SignaturePad
                  onChange={(s) => {
                    setSig(s)
                    if (s) clearErr('_signature')
                  }}
                  className="sa-pad"
                  label="חתימה"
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
                <span>{fill(def.sign.consent, values)}</span>
              </label>
              {errors._agreed && (
                <div className="sa-err" role="alert">
                  <CircleAlert size={14} aria-hidden /> {errors._agreed}
                </div>
              )}
              <div className="sa-signrow">
                <button type="button" className="sa-btn" onClick={() => void sign()} disabled={signing}>
                  {signing ? <LoaderCircle size={20} className="spin" aria-hidden /> : <PenLine size={20} aria-hidden />}
                  {signing ? 'חותמים…' : 'חתימה על ההסכם'}
                </button>
              </div>
              {failure || left ? (
                <p className="sa-left" role="alert">
                  {failure ?? (left === 1 ? 'נשאר פרט אחד להשלים, הוא מסומן באדום.' : `נשארו ${left} פרטים להשלים, הם מסומנים באדום.`)}
                </p>
              ) : null}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
