'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Field, ItemsTable, type Ctx } from '@/components/contracts/ContractForm'
import { api, errorBox, errorText, formatWhen, primary, secondary, textLink } from '@/components/ops-forms/shared'
import { itemsOf, newItem, type ItemRow } from '@/lib/contracts/definition'
import { ITEMS_KEY, stepErrors } from '@/lib/contracts/validate'
import type { EmbedContext } from '@/lib/embed'
import { INVITE_STATE_WORD as STATE_WORD, InviteStatus as Status } from '@/components/contracts/InviteStatus'
import type { SupplierPanel } from '@/server/contracts/invites'
import { EmbedFrame } from './EmbedFrame'

/**
 * Inside a CRM supplier card: set the items and the terms, send the supplier a
 * private link to sign, and see where it stands. The supplier's own details
 * come from the card; the supplier checks and corrects them before signing.
 */
type Frame = { signedIn: boolean; origins: string[]; panels: string[]; retried: boolean; publicUrl: string }
type Ready = Extract<SupplierPanel, { ok: true }>

export function EmbedSupplierAgreement({ frame, recordRef, panel }: { frame: Frame; recordRef: string | null; panel: SupplierPanel | null }) {
  return <EmbedFrame {...frame} needsRecord={!recordRef}>{(context) => (recordRef ? <Panel recordRef={recordRef} panel={panel} context={context} /> : null)}</EmbedFrame>
}

function Panel({ recordRef, panel, context }: { recordRef: string; panel: SupplierPanel | null; context: EmbedContext }) {
  const router = useRouter()
  const asked = useRef(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // A supplier this system has not seen yet (a laptop without the CRM): bring the card over once, then render again.
  useEffect(() => {
    if (panel?.ok || asked.current) return
    asked.current = true
    void api('/api/embed/supplier', 'POST', { ref: recordRef, claimed: context.supplier ?? {} }).then((r) => (r.ok ? router.refresh() : setLoadError(panel?.ok === false ? panel.message : errorText(r, 'לא הצלחנו לטעון את הספק.'))))
  }, [panel, recordRef, context.supplier, router])

  if (!panel?.ok) {
    return loadError ? (
      <p role="alert" className={`m-4 ${errorBox}`}>
        {loadError}
      </p>
    ) : (
      <p role="status" className="p-6 text-center text-sm text-muted">
        טוען את הספק…
      </p>
    )
  }
  return <Ready recordRef={recordRef} panel={panel} />
}

function Ready({ recordRef, panel }: { recordRef: string; panel: Ready }) {
  const router = useRouter()
  const [latest, ...older] = panel.invites
  const open = latest?.state === 'open' ? latest : null
  const [preparing, setPreparing] = useState(!latest)
  const { contact } = panel
  const reachable = Boolean(contact.mobile || contact.email)

  return (
    <main className="flex min-h-dvh flex-col gap-4 bg-bg p-4 text-fg">
      <header>
        <h1 className="text-lg font-bold">{panel.definition.title}</h1>
        <p className="mt-1 text-sm text-muted">
          {[contact.contactName, contact.businessName].filter(Boolean).join(', ')}
          {contact.mobile ? (
            <>
              {' · '}
              <span dir="ltr">{contact.mobile}</span>
            </>
          ) : null}
          {contact.email ? (
            <>
              {' · '}
              <span dir="ltr">{contact.email}</span>
            </>
          ) : null}
        </p>
      </header>

      {latest ? <Status invite={latest} onChange={() => router.refresh()} /> : null}

      {!reachable ? (
        <p className={errorBox}>לכרטיס הספק אין נייד ואין מייל של איש קשר. השלימו אותם ב-Fireberry כדי לשלוח הסכם לחתימה.</p>
      ) : preparing ? (
        <Prepare recordRef={recordRef} panel={panel} replaces={Boolean(open)} onSent={() => (setPreparing(false), router.refresh())} onCancel={latest ? () => setPreparing(false) : undefined} />
      ) : (
        <div>
          <button type="button" className={secondary} onClick={() => setPreparing(true)}>
            {open ? 'שליחת הסכם מעודכן' : 'שליחת הסכם חדש'}
          </button>
          {open ? <p className="mt-1 text-xs text-muted">הסכם מעודכן מחליף את הקישור שכבר נשלח.</p> : null}
        </div>
      )}

      {older.length ? (
        <section>
          <h2 className="text-sm font-semibold text-muted">קודמים</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {older.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-line bg-surface px-4 py-3 text-sm">
                <span>
                  {STATE_WORD[i.state]} · <span suppressHydrationWarning>{formatWhen(i.contract?.signedAt ?? i.sentAt)}</span>
                </span>
                {i.contract ? (
                  <a className={textLink} href={`/api/contracts/${i.contract.id}/pdf`} target="_blank" rel="noreferrer">
                    PDF
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  )
}

/** The staff member's part of the agreement: the items and the terms. */
function Prepare({ recordRef, panel, replaces, onSent, onCancel }: { recordRef: string; panel: Ready; replaces: boolean; onSent: () => void; onCancel?: () => void }) {
  const def = panel.definition
  const itemsDef = itemsOf(def)
  const [values, setValues] = useState(panel.values)
  const [items, setItems] = useState<ItemRow[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const drop = (k: string) => setErrors((e) => Object.fromEntries(Object.entries(e).filter(([key]) => key !== k)))

  const c: Ctx = {
    draft: { values, items, agentId: null },
    errors,
    touched,
    set: (k, v) => (setValues((old) => ({ ...old, [k]: v })), drop(k)),
    touch: (k) => setTouched((t) => ({ ...t, [k]: true })),
  }

  async function send() {
    const errs = Object.assign({}, ...panel.prepareSteps.map((s) => stepErrors({ ...def, askAgent: false }, s, values, items, null))) as Record<string, string>
    setErrors(errs)
    if (Object.keys(errs).length) return setFailure(errs[ITEMS_KEY] ?? 'נשארו פרטים לתקן.')
    setBusy(true)
    setFailure(null)
    const r = await api<{ ok?: boolean; errors?: Record<string, string> }>('/api/contracts/invites', 'POST', { ref: recordRef, values, items })
    setBusy(false)
    if (r.ok) return onSent()
    if (r.data?.errors) setErrors(r.data.errors)
    setFailure(errorText(r, 'השליחה נכשלה. נסו שוב.'))
  }

  return (
    <section className="sa sa-embed rounded-[var(--radius-card)] border border-line bg-surface p-4" dir="rtl">
      <h2 className="text-base font-bold">מה סוכם עם הספק?</h2>
      <p className="mb-4 mt-1 text-sm text-muted">ממלאים כאן את המוצרים והתנאים. את פרטי העסק והבנק הספק יבדוק ויתקן בעצמו לפני החתימה.</p>
      {panel.prepareSteps.map((s) =>
        def.steps[s].sections.map((section, i) =>
          section.kind === 'items' ? (
            <ItemsTable
              key={`${s}-${i}`}
              c={c}
              items={section.items}
              setRow={(id, p) => (setItems((rows) => rows.map((r) => (r.id === id ? { ...r, ...p } : r))), drop(id))}
              addRow={(kind) => (itemsDef ? (setItems((rows) => [...rows, newItem(itemsDef, kind)]), drop(ITEMS_KEY)) : undefined)}
              removeRow={(id) => setItems((rows) => rows.filter((r) => r.id !== id))}
            />
          ) : (
            <fieldset key={`${s}-${i}`} className="sa-group" style={{ marginTop: 22 }}>
              <div className={`sa-grid ${section.columns === 3 ? 'three' : section.columns === 2 ? 'two' : ''}`}>
                {section.fields.map((f) => (
                  <Field key={f.key} c={c} f={f} />
                ))}
              </div>
            </fieldset>
          ),
        ),
      )}
      {failure ? (
        <p role="alert" className={`mt-4 ${errorBox}`}>
          {failure}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button type="button" className={primary} disabled={busy} onClick={() => void send()}>
          {busy ? 'שולחים…' : 'שליחה לספק לחתימה'}
        </button>
        {onCancel ? (
          <button type="button" className={secondary} disabled={busy} onClick={onCancel}>
            ביטול
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-muted">
        הקישור נשלח ב-SMS ובמייל לאיש הקשר שבכרטיס.{replaces ? ' הקישור הקודם יפסיק לעבוד.' : ''}
      </p>
    </section>
  )
}
