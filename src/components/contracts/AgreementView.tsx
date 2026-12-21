'use client'

/**
 * The agreement as something to read: the deal at a glance and the full text.
 * The private link's page is built from these, and an agent opens them over
 * the form, at any step, to show the supplier what they are about to sign.
 */
import { useEffect, useRef } from 'react'
import { ArrowRight } from 'lucide-react'
import { BANKS, LETTERS, allFields, fill, itemsOf, type ContractDefinition, type ContractValues, type FieldDef, type ItemRow } from '@/lib/contracts/definition'
import { itemError } from '@/lib/contracts/validate'

/** A field's value as people read it. */
export function shown(f: FieldDef, value: string) {
  if (f.type === 'bank') return value ? `${BANKS.find((b) => b.n === value)?.name ?? ''} (${value})` : ''
  return value
}

/** The agreement's text as it will print, less the parts shown on their own. `itemsAt`: where the reader finds the items table. */
export function AgreementText({ def, values, itemsAt }: { def: ContractDefinition; values: ContractValues; itemsAt: string }) {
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
                {n}. {fill(b.title, values)} ({itemsAt})
              </h4>
            )
          case 'clause':
            n++
            return (
              <div key={i}>
                <h4>
                  {n}. {fill(b.title, values)}
                </h4>
                {b.items.map((t, j) =>
                  b.lettered ? (
                    <p key={j} className="lettered">
                      <span>{LETTERS[j] ?? j + 1}. </span>
                      <span>{fill(t, values)}</span>
                    </p>
                  ) : (
                    <p key={j}>{fill(t, values)}</p>
                  ),
                )}
              </div>
            )
          case 'box':
            return (
              <div key={i} className="sa-termsbox">
                {b.lines.map((l, j) => (
                  <p key={j}>{fill(l, values).replace(/\*\*/g, '')}</p>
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

/** What was agreed: every item with its price or discount, then the terms. */
export function DealList({ def, items, fields, values }: { def: ContractDefinition; items: ItemRow[]; fields: FieldDef[]; values: ContractValues }) {
  const itemsDef = itemsOf(def)
  const note = items.length ? [itemsDef?.audience, itemsDef?.note].filter(Boolean).join('. ') : ''
  return (
    <>
      <ul className="sa-deal">
        {itemsDef &&
          items.map((r) => (
            <li key={r.id}>
              <div className="n">
                {r.name || itemsDef.labels[r.kind].label}
                {r.details && <span className="d">{r.details}</span>}
              </div>
              <div className="p">
                <b>{r.kind === 'discount' ? `${r.discountPct}%` : `${r.netPrice} ₪`}</b>
                <span>{r.kind === 'discount' ? 'הנחה משווי השובר' : itemsDef.columns[3]}</span>
                {r.kind === 'fixed' && r.listPrice && (
                  <span>
                    {itemsDef.columns[2]}: {r.listPrice} ₪
                  </span>
                )}
              </div>
            </li>
          ))}
        {fields.map((f) => (
          <li key={f.key}>
            <div className="n">
              {f.label}
              {f.hint && <span className="d">{f.hint}</span>}
            </div>
            <div className="p word">
              <b>{shown(f, values[f.key])}</b>
            </div>
          </li>
        ))}
      </ul>
      {note && <p className="sa-dealnote">{note}</p>}
    </>
  )
}

/** The whole agreement over the form, to turn the tablet to the supplier. What is not filled yet is a blank line. */
export function AgreementViewer({ def, values, items, onClose }: { def: ContractDefinition; values: ContractValues; items: ItemRow[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    // The page behind must not scroll under the reader's finger.
    const before = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.documentElement.style.overflow = before
      dialog?.close()
    }
  }, [])

  const ready = items.filter((r) => !itemError(r))
  const terms = def.steps
    .filter((s) => s.sections.some((x) => x.kind === 'items'))
    .flatMap((s) => s.sections.flatMap((x) => (x.kind === 'fields' ? x.fields : [])))
    .filter((f) => (values[f.key] ?? '').trim())
  const printed = { ...values, ...Object.fromEntries(allFields(def).map((f) => [f.key, (values[f.key] ?? '').trim() || '________'])) }

  return (
    <dialog
      ref={ref}
      className="sa sa-doc sa-viewer"
      dir="rtl"
      aria-label={`${def.title}, לקריאה`}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="sa-viewbar">
        <button type="button" className="sa-read" onClick={onClose}>
          <ArrowRight size={18} aria-hidden /> חזרה לטופס
        </button>
        <span>{def.title}</span>
      </div>
      <div className="sa-sheet">
        {ready.length > 0 && (
          <section className="sa-part" aria-labelledby="view-deal">
            <header>
              <h2 id="view-deal">סיכום ההסכם</h2>
            </header>
            <div>
              <DealList def={def} items={ready} fields={terms} values={values} />
            </div>
          </section>
        )}
        <section className="sa-part" aria-labelledby="view-terms">
          <header>
            <h2 id="view-terms">ההסכם המלא</h2>
            <p>זה הנוסח שיופיע בעותק החתום.</p>
          </header>
          <AgreementText def={def} values={printed} itemsAt={ready.length ? 'הפירוט מופיע ב״סיכום ההסכם״ למעלה' : 'את המוצרים והמחירים ממלאים בטופס'} />
        </section>
      </div>
    </dialog>
  )
}
