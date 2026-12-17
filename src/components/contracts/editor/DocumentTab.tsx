'use client'

import type { ContractDefinition, DocBlock } from '@/lib/contracts/definition'
import { BLOCK_TYPES, placeholderKeys } from '@/lib/contracts/definition-check'
import { AddButton, AreaIn, FieldChips, RowTools, TextIn, ghostBtn, inputCls, swap, useInsertTarget, type Bind, type Update } from './parts'

const NEW_BLOCK: Record<DocBlock['type'], () => DocBlock> = {
  addressee: () => ({ type: 'addressee' }),
  subject: () => ({ type: 'subject', text: 'הנדון: ' }),
  heading: () => ({ type: 'heading', text: '' }),
  paragraph: () => ({ type: 'paragraph', text: '' }),
  clause: () => ({ type: 'clause', title: '', items: [''] }),
  items: () => ({ type: 'items', title: 'המוצרים והמחירים שסוכמו:' }),
  box: () => ({ type: 'box', lines: [''] }),
  fieldGrid: () => ({ type: 'fieldGrid', title: '', cells: [{ label: '', value: '' }] }),
  signatures: () => ({ type: 'signatures', title: 'חתימות' }),
  pageBreak: () => ({ type: 'pageBreak' }),
}
const ADD_ORDER: DocBlock['type'][] = ['paragraph', 'clause', 'heading', 'subject', 'box', 'fieldGrid', 'items', 'signatures', 'addressee', 'pageBreak']
const NOTE: Partial<Record<DocBlock['type'], string>> = {
  addressee: 'שם העסק, איש הקשר והכתובת מהטופס, ותאריך החתימה. מתמלא לבד.',
  pageBreak: 'מה שאחריו מתחיל בעמוד חדש.',
  signatures: 'פרטי החותם, חתימת הלקוח וחתימת החברה. מתמלא לבד.',
  items: 'הטבלה שמולאה בטופס, כמו שהיא. הסעיף ממוספר אוטומטית.',
}

/** The printed agreement, part by part, top to bottom. */
export function DocumentTab({ def, update }: { def: ContractDefinition; update: Update }) {
  const { bind, insert } = useInsertTarget()
  const hasItemsTable = def.steps.some((s) => s.sections.some((x) => x.kind === 'items'))
  const set = (i: number, fn: (block: DocBlock) => void) => update((d) => fn(d.document[i]))

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">זה המסמך שנחתם ונשמר כ-PDF. סעיפים ממוספרים מקבלים מספר לבד, לפי הסדר.</p>
      <div className="z-10 lg:sticky lg:top-[var(--editor-bar,4.5rem)]">
        <FieldChips fields={placeholderKeys(def)} onPick={insert} />
      </div>
      {def.document.map((block, i) => (
        <section key={i} className="rounded-[var(--radius-card)] border border-line bg-surface">
          <header className="flex items-center justify-between gap-2 ps-4">
            <h3 className="text-sm font-semibold text-muted">{BLOCK_TYPES[block.type]}</h3>
            <RowTools what={`החלק ${BLOCK_TYPES[block.type]}`} onUp={i > 0 ? () => update((d) => swap(d.document, i, i - 1)) : undefined} onDown={i < def.document.length - 1 ? () => update((d) => swap(d.document, i, i + 1)) : undefined} onDelete={() => update((d) => void d.document.splice(i, 1))} />
          </header>
          <div className="flex flex-col gap-3 px-4 pb-4">
            <BlockEditor block={block} set={(fn) => set(i, fn)} bind={bind} />
            {NOTE[block.type] ? <p className="text-xs text-muted">{NOTE[block.type]}</p> : null}
          </div>
        </section>
      ))}
      <div className="rounded-[var(--radius-card)] border border-dashed border-line p-4">
        <p className="text-sm font-medium text-fg">הוספת חלק בסוף המסמך</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {ADD_ORDER.filter((t) => (t === 'items' ? hasItemsTable && !def.document.some((b) => b.type === 'items') : t === 'signatures' ? !def.document.some((b) => b.type === 'signatures') : true)).map((t) => (
            <AddButton key={t} onClick={() => update((d) => void d.document.push(NEW_BLOCK[t]()))}>
              {BLOCK_TYPES[t]}
            </AddButton>
          ))}
        </div>
      </div>
    </div>
  )
}

function BlockEditor({ block, set, bind }: { block: DocBlock; set: (fn: (block: DocBlock) => void) => void; bind: Bind }) {
  // Each writer names the part it changes, so it stays right however the block was edited since.
  const text = (v: string) => set((b) => void ('text' in b && (b.text = v)))
  const title = (v: string) => set((b) => void ('title' in b && (b.title = v)))
  const lines = (v: string) => set((b) => void (b.type === 'clause' ? (b.items = v.split('\n')) : b.type === 'box' && (b.lines = v.split('\n'))))

  switch (block.type) {
    case 'subject':
    case 'heading':
      return <TextIn label="הטקסט" value={block.text} onChange={text} focus={bind(text)} />
    case 'paragraph':
      return <AreaIn label="הטקסט" rows={3} value={block.text} onChange={text} focus={bind(text)} />
    case 'clause':
      return (
        <>
          <TextIn label="כותרת הסעיף" value={block.title} onChange={title} focus={bind(title)} />
          <AreaIn label="תוכן הסעיף" hint="כל שורה היא תת-סעיף נפרד. Enter פותח תת-סעיף חדש." rows={Math.min(14, Math.max(3, block.items.length + 2))} value={block.items.join('\n')} onChange={lines} focus={bind(lines)} />
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-fg">
            <input type="checkbox" checked={Boolean(block.lettered)} onChange={(e) => set((b) => void (b.type === 'clause' && (b.lettered = e.target.checked)))} />
            לסמן את תתי-הסעיפים באותיות (א, ב, ג)
          </label>
        </>
      )
    case 'items':
    case 'signatures':
      return <TextIn label={block.type === 'items' ? 'המשפט שמעל הטבלה' : 'כותרת'} value={block.title} onChange={title} focus={bind(title)} />
    case 'box':
      return <AreaIn label="השורות במסגרת" hint="שורה בכל שורה. טקסט בין שתי כוכביות מכל צד (**כך**) יודגש." rows={Math.max(3, block.lines.length + 1)} value={block.lines.join('\n')} onChange={lines} focus={bind(lines)} />
    case 'fieldGrid':
      return (
        <>
          <TextIn label="כותרת הטבלה" value={block.title} onChange={title} focus={bind(title)} />
          <ul className="flex flex-col gap-2">
            {block.cells.map((cell, ci) => {
              const cellSet = (fn: (c: { label: string; value: string; wide?: boolean }) => void) => set((b) => void (b.type === 'fieldGrid' && fn(b.cells[ci])))
              const value = (v: string) => cellSet((c) => void (c.value = v))
              return (
                <li key={ci} className="grid items-end gap-2 rounded-lg border border-line bg-bg p-2 sm:grid-cols-[1fr_1fr_auto_auto]">
                  <label className="text-xs text-muted">
                    מה כתוב ליד
                    <input className={`${inputCls} mt-1`} value={cell.label} onChange={(e) => cellSet((c) => void (c.label = e.target.value))} />
                  </label>
                  <label className="text-xs text-muted">
                    מה מופיע (לוחצים כאן ואז על שדה למעלה)
                    <input className={`${inputCls} mt-1`} value={cell.value} onChange={(e) => value(e.target.value)} {...bind(value)} />
                  </label>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-fg">
                    <input type="checkbox" checked={Boolean(cell.wide)} onChange={(e) => cellSet((c) => void (c.wide = e.target.checked))} />
                    שורה מלאה
                  </label>
                  <RowTools
                    what="השורה"
                    onUp={ci > 0 ? () => set((b) => void (b.type === 'fieldGrid' && swap(b.cells, ci, ci - 1))) : undefined}
                    onDown={ci < block.cells.length - 1 ? () => set((b) => void (b.type === 'fieldGrid' && swap(b.cells, ci, ci + 1))) : undefined}
                    onDelete={() => set((b) => void (b.type === 'fieldGrid' && b.cells.splice(ci, 1)))}
                  />
                </li>
              )
            })}
          </ul>
          <div>
            <button type="button" className={ghostBtn} onClick={() => set((b) => void (b.type === 'fieldGrid' && b.cells.push({ label: '', value: '' })))}>
              + שורה
            </button>
          </div>
        </>
      )
    default:
      return null
  }
}
