'use client'

import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { Switch } from '@/components/ops-forms/shared'
import { itemsOf, type ContractDefinition, type FieldDef, type FieldRole, type FieldType, type ItemKind, type ItemsDef, type StepIcon } from '@/lib/contracts/definition'
import { FIELD_ROLES, FIELD_TYPES, STEP_ICONS, fieldKeys, freshId } from '@/lib/contracts/definition-check'
import { SUPPLIER_AGREEMENT } from '@/lib/contracts/supplier-agreement'
import { AddButton, AreaIn, Labeled, Panel, RowTools, TextIn, ghostBtn, inputCls, swap, type Update } from './parts'

const KIND_WORD: Record<ItemKind, string> = { discount: 'שורת הנחה באחוזים (גיפטקארד)', fixed: 'שורת מחיר קבוע (מוצר)' }
const starterItems = (): ItemsDef => structuredClone(itemsOf(SUPPLIER_AGREEMENT)!)

/** The form's steps, their fields, and the items table. The summary-and-signature step is always last and is not listed here. */
export function StepsTab({ def, update }: { def: ContractDefinition; update: Update }) {
  const [openField, setOpenField] = useState<string | null>(null)
  const hasItems = def.steps.some((s) => s.sections.some((x) => x.kind === 'items'))
  const usedRoles = new Map<FieldRole, string>()
  for (const s of def.steps) for (const sec of s.sections) if (sec.kind === 'fields') for (const f of sec.fields) if (f.role) usedRoles.set(f.role, f.key)

  const addField = (si: number, ci: number) => {
    const key = freshId('field', fieldKeys(def))
    update((d) => {
      const sec = d.steps[si].sections[ci]
      if (sec.kind === 'fields') sec.fields.push({ key, label: 'שדה חדש', type: 'text' })
    })
    setOpenField(key)
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">כל שלב הוא מסך אחד בטופס. אחרי השלבים האלה מגיע תמיד שלב הסיכום והחתימה.</p>
      {def.steps.map((step, si) => (
        <Panel
          key={step.id}
          title={`שלב ${si + 1}${step.title ? `: ${step.title}` : ''}`}
          tools={
            <RowTools
              what={`השלב ${step.title}`}
              onUp={si > 0 ? () => update((d) => swap(d.steps, si, si - 1)) : undefined}
              onDown={si < def.steps.length - 1 ? () => update((d) => swap(d.steps, si, si + 1)) : undefined}
              onDelete={def.steps.length > 1 ? () => window.confirm(`למחוק את השלב "${step.title}" עם כל השדות שבו?`) && update((d) => void d.steps.splice(si, 1)) : undefined}
            />
          }
        >
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_9rem]">
            <TextIn label="כותרת השלב" value={step.title} onChange={(v) => update((d) => void (d.steps[si].title = v))} />
            <TextIn label="שורה מתחת לכותרת" value={step.subtitle ?? ''} onChange={(v) => update((d) => void (d.steps[si].subtitle = v))} />
            <Labeled label="אייקון">
              <select className={inputCls} value={step.icon} onChange={(e) => update((d) => void (d.steps[si].icon = e.target.value as StepIcon))}>
                {(Object.keys(STEP_ICONS) as StepIcon[]).map((i) => (
                  <option key={i} value={i}>
                    {STEP_ICONS[i]}
                  </option>
                ))}
              </select>
            </Labeled>
          </div>

          {step.sections.map((sec, ci) => {
            const tools = (
              <RowTools
                what={sec.kind === 'items' ? 'טבלת המוצרים' : 'קבוצת השדות'}
                onUp={ci > 0 ? () => update((d) => swap(d.steps[si].sections, ci, ci - 1)) : undefined}
                onDown={ci < step.sections.length - 1 ? () => update((d) => swap(d.steps[si].sections, ci, ci + 1)) : undefined}
                onDelete={() => (sec.kind === 'items' || sec.fields.length ? window.confirm(sec.kind === 'items' ? 'למחוק את טבלת המוצרים מהטופס?' : 'למחוק את הקבוצה עם כל השדות שבה?') : true) && update((d) => void d.steps[si].sections.splice(ci, 1))}
              />
            )
            if (sec.kind === 'items') {
              return (
                <div key={ci} className="rounded-xl border border-line bg-bg p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-fg">טבלת מוצרים</h4>
                    {tools}
                  </div>
                  <ItemsEditor items={sec.items} change={(fn) => update((d) => void (d.steps[si].sections[ci].kind === 'items' && fn((d.steps[si].sections[ci] as { items: ItemsDef }).items)))} />
                </div>
              )
            }
            return (
              <div key={ci} className="rounded-xl border border-line bg-bg p-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div className="grid flex-1 gap-3 sm:grid-cols-[1fr_10rem]">
                    <TextIn label="כותרת הקבוצה" placeholder="לא חובה" value={sec.title ?? ''} onChange={(v) => update((d) => void ((d.steps[si].sections[ci] as { title?: string }).title = v))} />
                    <Labeled label="שדות בשורה">
                      <select className={inputCls} value={sec.columns ?? 1} onChange={(e) => update((d) => void ((d.steps[si].sections[ci] as { columns?: 2 | 3 }).columns = e.target.value === '1' ? undefined : (Number(e.target.value) as 2 | 3)))}>
                        <option value={1}>אחד</option>
                        <option value={2}>שניים</option>
                        <option value={3}>שלושה</option>
                      </select>
                    </Labeled>
                  </div>
                  {tools}
                </div>
                <ul className="mt-3 flex flex-col gap-2">
                  {sec.fields.map((f, fi) => {
                    const change = (fn: (field: FieldDef) => void) =>
                      update((d) => {
                        const s = d.steps[si].sections[ci]
                        if (s.kind === 'fields') fn(s.fields[fi])
                      })
                    const open = openField === f.key
                    return (
                      <li key={f.key} className={`rounded-lg border bg-surface ${open ? 'border-brand' : 'border-line'}`}>
                        <div className="flex items-center justify-between gap-2 ps-3">
                          <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-start" aria-expanded={open} onClick={() => setOpenField(open ? null : f.key)}>
                            <Pencil size={14} className="shrink-0 text-muted" aria-hidden />
                            <span className="truncate text-sm font-medium text-fg">{f.label || 'שדה בלי שם'}</span>
                            <span className="shrink-0 rounded-full bg-bg px-2 py-0.5 text-xs text-muted">{FIELD_TYPES[f.type]}</span>
                            {f.required ? <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">חובה</span> : null}
                          </button>
                          <RowTools
                            what={`השדה ${f.label}`}
                            onUp={fi > 0 ? () => update((d) => void (d.steps[si].sections[ci].kind === 'fields' && swap((d.steps[si].sections[ci] as { fields: FieldDef[] }).fields, fi, fi - 1))) : undefined}
                            onDown={fi < sec.fields.length - 1 ? () => update((d) => void (d.steps[si].sections[ci].kind === 'fields' && swap((d.steps[si].sections[ci] as { fields: FieldDef[] }).fields, fi, fi + 1))) : undefined}
                            onDelete={() => update((d) => void (d.steps[si].sections[ci].kind === 'fields' && (d.steps[si].sections[ci] as { fields: FieldDef[] }).fields.splice(fi, 1)))}
                          />
                        </div>
                        {open ? <FieldEditor field={f} change={change} takenRoles={usedRoles} /> : null}
                      </li>
                    )
                  })}
                </ul>
                <div className="mt-3">
                  <AddButton onClick={() => addField(si, ci)}>הוספת שדה</AddButton>
                </div>
              </div>
            )
          })}

          <div className="flex flex-wrap gap-2">
            <AddButton onClick={() => update((d) => void d.steps[si].sections.push({ kind: 'fields', fields: [] }))}>קבוצת שדות</AddButton>
            {hasItems ? null : <AddButton onClick={() => update((d) => void d.steps[si].sections.push({ kind: 'items', items: starterItems() }))}>טבלת מוצרים</AddButton>}
          </div>
        </Panel>
      ))}
      <div>
        <button type="button" className={ghostBtn} onClick={() => update((d) => void d.steps.push({ id: freshId('step', d.steps.map((s) => s.id)), title: 'שלב חדש', icon: 'details', sections: [{ kind: 'fields', fields: [] }] }))} disabled={def.steps.length >= 8}>
          + שלב חדש
        </button>
      </div>
    </div>
  )
}

function FieldEditor({ field, change, takenRoles }: { field: FieldDef; change: (fn: (field: FieldDef) => void) => void; takenRoles: Map<FieldRole, string> }) {
  return (
    <div className="grid gap-4 border-t border-line p-3 sm:grid-cols-2">
      <TextIn label="שם השדה" value={field.label} onChange={(v) => change((f) => void (f.label = v))} />
      <Labeled label="סוג">
        <select
          className={inputCls}
          value={field.type}
          onChange={(e) =>
            change((f) => {
              f.type = e.target.value as FieldType
              if (f.type === 'choice') f.options = f.options?.length ? f.options : ['אפשרות 1', 'אפשרות 2']
              else {
                delete f.options
                delete f.allowOther
              }
            })
          }
        >
          {(Object.keys(FIELD_TYPES) as FieldType[]).map((t) => (
            <option key={t} value={t}>
              {FIELD_TYPES[t]}
            </option>
          ))}
        </select>
      </Labeled>
      <div className="flex min-h-11 items-center justify-between gap-3 self-start rounded-lg border border-line px-3 sm:mt-6">
        <span className="text-sm font-medium text-fg">שדה חובה</span>
        <Switch checked={Boolean(field.required)} onChange={(v) => change((f) => void (f.required = v))} label="שדה חובה" />
      </div>
      <Labeled label="מה המערכת עושה עם השדה" hint="כך המערכת יודעת לאן לשלוח הודעות, מה להציג ברשימה ומה לשמור ב-Fireberry.">
        <select className={inputCls} value={field.role ?? ''} onChange={(e) => change((f) => void (e.target.value ? (f.role = e.target.value as FieldRole) : delete f.role))}>
          <option value="">שום דבר מיוחד</option>
          {(Object.keys(FIELD_ROLES) as FieldRole[])
            .filter((r) => r !== 'signerName')
            .map((r) => (
              <option key={r} value={r} disabled={takenRoles.has(r) && takenRoles.get(r) !== field.key}>
                {FIELD_ROLES[r]}
                {takenRoles.has(r) && takenRoles.get(r) !== field.key ? ' (כבר בשימוש)' : ''}
              </option>
            ))}
        </select>
      </Labeled>
      <TextIn label="הסבר קצר מתחת לשדה" placeholder="לא חובה" value={field.hint ?? ''} onChange={(v) => change((f) => void (f.hint = v))} />
      <TextIn label="טקסט לדוגמה בתוך השדה" placeholder="לא חובה" value={field.placeholder ?? ''} onChange={(v) => change((f) => void (f.placeholder = v))} />
      {field.type === 'choice' ? (
        <>
          <AreaIn label="האפשרויות" hint="אפשרות בכל שורה" rows={Math.max(3, (field.options?.length ?? 0) + 1)} value={(field.options ?? []).join('\n')} onChange={(v) => change((f) => void (f.options = v.split('\n')))} />
          <div className="flex flex-col gap-3">
            <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line px-3 sm:mt-6">
              <span className="text-sm font-medium text-fg">כפתור &quot;אחר&quot; עם טקסט חופשי</span>
              <Switch checked={Boolean(field.allowOther)} onChange={(v) => change((f) => void (f.allowOther = v))} label="כפתור אחר" />
            </div>
            <TextIn label="מה מסומן מראש" placeholder="לא חובה" value={field.default ?? ''} onChange={(v) => change((f) => void (f.default = v))} />
          </div>
        </>
      ) : null}
    </div>
  )
}

function ItemsEditor({ items, change }: { items: ItemsDef; change: (fn: (items: ItemsDef) => void) => void }) {
  const COLUMN_WORD = ['עמודה 1: סוג', 'עמודה 2: פירוט', 'עמודה 3: מחירון', 'עמודה 4: מחיר נטו']
  return (
    <div className="mt-3 flex flex-col gap-4">
      <TextIn label="שורה מעל הטבלה" placeholder="לא חובה" value={items.audience ?? ''} onChange={(v) => change((it) => void (it.audience = v))} />
      <fieldset>
        <legend className="text-sm font-medium text-fg">אילו שורות אפשר להוסיף?</legend>
        <div className="mt-1 flex flex-col gap-3">
          {(['discount', 'fixed'] as ItemKind[]).map((kind) => {
            const on = items.kinds.includes(kind)
            return (
              <div key={kind} className={`rounded-lg border bg-surface p-3 ${on ? 'border-brand' : 'border-line'}`}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-fg">
                  <input type="checkbox" checked={on} onChange={() => change((it) => void (it.kinds = (['discount', 'fixed'] as ItemKind[]).filter((k) => (k === kind ? !on : it.kinds.includes(k)))))} />
                  {KIND_WORD[kind]}
                </label>
                {on ? (
                  <div className="mt-2 grid gap-3 sm:grid-cols-3">
                    <TextIn label="שם סוג השורה" value={items.labels[kind].label} onChange={(v) => change((it) => void (it.labels[kind].label = v))} />
                    <TextIn label="טקסט כפתור ההוספה" value={items.labels[kind].add} onChange={(v) => change((it) => void (it.labels[kind].add = v))} />
                    <TextIn label="שם שמופיע מראש בשורה" placeholder="לא חובה" value={items.labels[kind].defaultName ?? ''} onChange={(v) => change((it) => void (it.labels[kind].defaultName = v))} />
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-4">
        {items.columns.map((c, i) => (
          <TextIn key={i} label={COLUMN_WORD[i]} value={c} onChange={(v) => change((it) => void (it.columns[i] = v))} />
        ))}
      </div>
      <TextIn label="הערה מתחת לטבלה" placeholder="לא חובה" value={items.note ?? ''} onChange={(v) => change((it) => void (it.note = v))} />
    </div>
  )
}
