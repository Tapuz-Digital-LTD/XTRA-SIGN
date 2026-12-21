'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Field, ItemsTable, type Ctx } from '@/components/contracts/ContractForm'
import { InviteForm, openDetails } from '@/components/contracts/InviteForm'
import { api, errorBox, errorText, formatWhen, primary, secondary, textLink } from '@/components/ops-forms/shared'
import { itemsOf, newItem, type ContractValues, type ItemRow } from '@/lib/contracts/definition'
import { ITEMS_KEY, stepErrors } from '@/lib/contracts/validate'
import type { EmbedContext } from '@/lib/embed'
import { INVITE_STATE_WORD as STATE_WORD, InviteStatus as Status } from '@/components/contracts/InviteStatus'
import type { InvitePreview, SupplierPanel } from '@/server/contracts/invites'
import { EmbedFrame } from './EmbedFrame'

/**
 * Inside a CRM supplier card: set the items and the terms, see exactly what the
 * supplier will get, send the private link, and see where it stands. The supplier's own details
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

/** The staff member's part of the agreement: the items and the terms, then a look at the result. Sending is only possible from there. */
function Prepare({ recordRef, panel, replaces, onSent, onCancel }: { recordRef: string; panel: Ready; replaces: boolean; onSent: () => void; onCancel?: () => void }) {
  const def = panel.definition
  const itemsDef = itemsOf(def)
  const [values, setValues] = useState(panel.values)
  const [items, setItems] = useState<ItemRow[]>(panel.items)
  const [preview, setPreview] = useState<InvitePreview | null>(null)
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

  async function look() {
    const errs = Object.assign({}, ...panel.prepareSteps.map((s) => stepErrors({ ...def, askAgent: false }, s, values, items, null))) as Record<string, string>
    setErrors(errs)
    if (Object.keys(errs).length) return setFailure(errs[ITEMS_KEY] ?? 'נשארו פרטים לתקן.')
    setBusy(true)
    setFailure(null)
    const r = await api<InvitePreview & { errors?: Record<string, string> }>('/api/contracts/invites/preview', 'POST', { ref: recordRef, values, items })
    setBusy(false)
    if (r.ok && r.data) return setPreview(r.data)
    if (r.data?.errors) setErrors(r.data.errors)
    setFailure(errorText(r, 'התצוגה המקדימה לא נטענה. נסו שוב.'))
  }

  if (preview) return <Preview recordRef={recordRef} preview={preview} body={{ values, items }} replaces={replaces} onBack={() => setPreview(null)} onSent={onSent} />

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
        <button type="button" className={primary} disabled={busy} onClick={() => void look()}>
          {busy ? 'טוענים…' : 'תצוגה מקדימה לפני שליחה'}
        </button>
        {onCancel ? (
          <button type="button" className={secondary} disabled={busy} onClick={onCancel}>
            ביטול
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-muted">
        בשלב הבא רואים בדיוק מה הספק יקבל. שום דבר לא נשלח לפני האישור שלכם.
      </p>
    </section>
  )
}

/** The supplier's own page, locked, with who gets it and what the message says. */
function Preview({ recordRef, preview, body, replaces, onBack, onSent }: { recordRef: string; preview: InvitePreview; body: { values: ContractValues; items: ItemRow[] }; replaces: boolean; onBack: () => void; onSent: () => void }) {
  const top = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const missing = openDetails(preview.definition, preview.editableSteps, preview.values)
  const { to } = preview

  useEffect(() => {
    top.current?.focus({ preventScroll: true })
    top.current?.scrollIntoView({ block: 'start' })
  }, [])

  async function send() {
    setBusy(true)
    setFailure(null)
    const r = await api('/api/contracts/invites', 'POST', { ref: recordRef, ...body })
    setBusy(false)
    if (r.ok) return onSent()
    setFailure(errorText(r, 'השליחה נכשלה. נסו שוב.'))
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="preview-title">
      <div>
        <h2 id="preview-title" ref={top} tabIndex={-1} className="scroll-mt-4 text-base font-bold outline-none">
          תצוגה מקדימה
        </h2>
        <p className="mt-1 text-sm text-muted">זה מה שהספק יראה. עוד לא נשלח כלום.</p>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm">
        <dt className="text-muted">יישלח אל</dt>
        <dd className="flex flex-wrap gap-x-3">
          {to.name ? <span className="font-semibold">{to.name}</span> : null}
          {to.mobile ? <span dir="ltr">{to.mobile}</span> : <span className="text-red-700">אין נייד בכרטיס</span>}
          {to.email ? <span dir="ltr">{to.email}</span> : <span className="text-red-700">אין מייל בכרטיס</span>}
        </dd>
        {to.mobile ? (
          <>
            <dt className="text-muted">ה-SMS</dt>
            <dd className="[overflow-wrap:anywhere]">{preview.sms.split(/(https?:\S+)/).map((t, i) => (i % 2 ? <bdi key={i} dir="ltr" className="text-muted">{t}</bdi> : t))}</dd>
          </>
        ) : null}
        {missing.length ? (
          <>
            <dt className="text-muted">הספק ישלים</dt>
            <dd>{missing.join(', ')}</dd>
          </>
        ) : null}
      </dl>

      <InviteForm token={null} definition={preview.definition} values={preview.values} items={preview.items} editableSteps={preview.editableSteps} sentBy={preview.sentBy} logo={null} />

      <div className="sticky bottom-0 -mx-4 -mb-4 border-t border-line bg-surface px-4 py-3">
        {failure ? (
          <p role="alert" className={`mb-3 ${errorBox}`}>
            {failure}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primary} disabled={busy} onClick={() => void send()}>
            {busy ? 'שולחים…' : 'אישור ושליחה לספק'}
          </button>
          <button type="button" className={secondary} disabled={busy} onClick={onBack}>
            חזרה לעריכה
          </button>
          {replaces ? <span className="text-xs text-muted">הקישור הקודם יפסיק לעבוד.</span> : null}
        </div>
      </div>
    </section>
  )
}
