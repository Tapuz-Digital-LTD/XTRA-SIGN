import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LETTERS, byRole, fill, itemCells, itemsOf, type ContractDefinition, type ContractValues, type ItemRow } from '@/lib/contracts/definition'
import { renderDocumentToPdf } from '@/server/crm/html-to-pdf'

/**
 * The printed agreement: the definition's document blocks, filled with what
 * was signed, as A4 HTML that Chrome turns into the PDF.
 */

export type SignedFacts = {
  values: ContractValues
  items: ItemRow[]
  /** PNG data URI of the signer's signature. */
  signature: string
  signedAt: Date
  agentName: string | null
  version: number
}

const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** A filled value, or a blank line to write on. */
const val = (s: string) => (s.replace(/[\s,]/g, '') ? `<b class="v">${esc(s)}</b>` : '<span class="blank"></span>')
/** Text with `**bold**` spans. */
const rich = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')

export const dateHe = (d: Date) => d.toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jerusalem' })

/**
 * A definition names an image file, never a path. The logo is in
 * public/contracts, since the form shows it too; the company's signature is
 * in ./assets, which no address serves: it is only ever printed into a PDF.
 */
const ASSET = /^[\w-]+\.(jpe?g|png)$/i
async function dataUri(relative: string, mime: string): Promise<string> {
  return `data:${mime};base64,${(await readFile(join(process.cwd(), relative))).toString('base64')}`
}
async function asset(name: string): Promise<string> {
  if (!ASSET.test(name)) return ''
  const mime = /png$/i.test(name) ? 'image/png' : 'image/jpeg'
  return dataUri(`src/server/contracts/assets/${name}`, mime)
    .catch(() => dataUri(`public/contracts/${name}`, mime))
    .catch(() => '')
}

export function documentHtml(def: ContractDefinition, facts: SignedFacts, assets: { fontRegular: string; fontBold: string; companySignature: string }): string {
  const { values } = facts
  const signedAt = dateHe(facts.signedAt)
  const extra = { signedAt, agentName: facts.agentName ?? '', version: String(facts.version) }
  const t = (s: string) => fill(s, values, extra)
  const items = itemsOf(def)
  let n = 0

  const blocks = def.document.map((b) => {
    switch (b.type) {
      case 'addressee': {
        const address = [byRole(def, values, 'address'), byRole(def, values, 'city')].filter(Boolean).join(', ')
        return `<div class="to"><div class="lines">
<div>לכבוד</div><div>${val(byRole(def, values, 'businessName'))}</div><div>${val(address)}</div>
<div>לידי: ${val(byRole(def, values, 'contactName'))}</div>
<div>נייד: ${val(byRole(def, values, 'mobile'))} · מייל: ${val(byRole(def, values, 'email'))}</div>
</div><div class="date">${esc(signedAt)}</div></div>`
      }
      case 'subject':
        return `<div class="subject"><span>${esc(t(b.text))}</span></div>`
      case 'heading':
        return `<h2>${esc(t(b.text))}</h2>`
      case 'paragraph':
        return `<p>${rich(t(b.text))}</p>`
      case 'clause': {
        n++
        const body = b.lettered
          ? `<ol class="letters">${b.items.map((it, i) => `<li><span class="l">${LETTERS[i] ?? i + 1}.</span><span>${rich(t(it))}</span></li>`).join('')}</ol>`
          : b.items.map((it) => `<p>${rich(t(it))}</p>`).join('')
        return `<section class="clause"><h3>${n}. ${esc(t(b.title))}</h3>${body}</section>`
      }
      case 'items': {
        n++
        if (!items) return ''
        const rows = facts.items.map((r) => `<tr>${itemCells(r, items).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
        const [c1, c2, c3, c4] = items.columns
        return `<h3>${n}. ${esc(t(b.title))}</h3>${items.audience ? `<div class="audience">${esc(items.audience)}</div>` : ''}
<table><thead><tr><th style="width:26%">${esc(c1)}</th><th>${esc(c2)}</th><th style="width:18%">${esc(c3)}</th><th style="width:22%">${esc(c4)}</th></tr></thead>
<tbody>${rows || '<tr><td colspan="4">&nbsp;</td></tr>'}</tbody></table>`
      }
      case 'pageBreak':
        return '<div class="page-break"></div>'
      case 'box':
        return `<div class="inv">${b.lines.map((l) => `<div>${rich(t(l))}</div>`).join('')}</div>`
      case 'fieldGrid':
        return `<h3>${esc(t(b.title))}</h3><div class="grid">${b.cells
          .map((c) => `<div class="cell"${c.wide ? ' style="grid-column:span 3"' : ''}><div class="k">${esc(c.label)}</div>${val(t(c.value))}</div>`)
          .join('')}</div>`
      case 'signatures':
        return `<h3>${esc(t(b.title))}</h3>
<div class="grid">
<div class="cell"><div class="k">שם החותם</div>${val(byRole(def, values, 'signerName'))}</div>
<div class="cell"><div class="k">תאריך חתימה</div>${val(signedAt)}</div>
${facts.agentName ? `<div class="cell"><div class="k">הוחתם ע"י</div>${val(facts.agentName)}</div>` : ''}
</div>
<div class="signs">
<div class="sign"><div class="box"><img src="${facts.signature}" alt=""></div><div class="cap">חתימת ${esc(byRole(def, values, 'businessName') || 'הצד השני')}</div></div>
<div class="sign"><div class="box">${assets.companySignature ? `<img src="${assets.companySignature}" alt="">` : ''}</div><div class="cap">חתימת ${esc(def.company.name)}</div></div>
</div>`
    }
  })

  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:'Simpler';src:url(${assets.fontRegular}) format('woff2');font-weight:400}
@font-face{font-family:'Simpler';src:url(${assets.fontBold}) format('woff2');font-weight:700}
@page{size:A4;margin:30mm 16mm 18mm 16mm}
*{box-sizing:border-box}
body{font-family:'Simpler',Arial,sans-serif;color:#212529;font-size:10.2pt;line-height:1.55;margin:0}
.to{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:5mm}
.to .lines div{margin:.6mm 0}
.to .date{color:#555}
.subject{text-align:center;font-weight:700;font-size:13pt;margin:4mm 0}
.subject span{border-bottom:2px solid #f7414b;padding-bottom:1mm}
p{margin:0 0 2.2mm;text-align:justify}
h2{font-size:11pt;margin:5mm 0 2mm}
h3{font-size:10.6pt;margin:4.5mm 0 1.6mm;break-after:avoid}
.letters{list-style:none;padding:0;margin:0}
.letters li{display:flex;gap:2mm;margin-bottom:1.6mm;text-align:justify}
.letters .l{flex:none;width:4mm;font-weight:700}
table{width:100%;border-collapse:collapse;margin:2mm 0 3mm;font-size:9.6pt}
tr{break-inside:avoid}
th{background:#f8f8ff;color:#5059ff;font-weight:700;text-align:right;padding:2mm 2.4mm;border:1px solid #dcdcf5}
td{padding:2mm 2.4mm;border:1px solid #e3e3ef;vertical-align:top}
.audience{font-weight:700;margin-bottom:1mm}
.v{font-weight:700}
.blank{display:inline-block;min-width:30mm;border-bottom:1px solid #999;height:1em}
.page-break{break-before:page}
.page-break+h2{margin-top:0}
.grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:2.5mm 6mm;margin:2mm 0 4mm}
.cell{border-bottom:1px solid #d9d9e6;padding-bottom:1mm}
.cell .k{font-size:8.6pt;color:#6b6b80}
.inv{background:#f8f8ff;border-radius:3mm;padding:3mm 4mm;margin-bottom:4mm}
.inv div{margin:.4mm 0}
.signs{display:flex;justify-content:space-between;gap:12mm;margin-top:6mm;break-inside:avoid}
.sign{flex:1;text-align:center}
.sign .box{height:30mm;display:flex;align-items:flex-end;justify-content:center;border-bottom:1.2px solid #212529;margin-bottom:1.6mm}
.sign img{max-height:28mm;max-width:100%;mix-blend-mode:multiply}
.sign .cap{font-size:9pt;color:#555}
.meta{margin-top:8mm;font-size:8pt;color:#8a8a9a;border-top:1px solid #eee;padding-top:2mm}
</style></head><body>
${blocks.join('\n')}
<div class="meta">${esc(def.title)} · נוסח ${facts.version} · נחתם דיגיטלית ב-XTRA Sign · ${esc(signedAt)}</div>
</body></html>`
}

export async function renderContractPdf(def: ContractDefinition, facts: SignedFacts): Promise<Buffer> {
  const [fontRegular, fontBold, companySignature, logo] = await Promise.all([
    dataUri('public/fonts/SimplerPro-Regular.woff2', 'font/woff2'),
    dataUri('public/fonts/SimplerPro-Bold.woff2', 'font/woff2'),
    asset(def.company.signatureImage),
    asset(def.company.logo),
  ])
  const html = documentHtml(def, facts, { fontRegular, fontBold, companySignature })
  return renderDocumentToPdf(html, {
    headerTemplate: logo ? `<div style="width:100%;text-align:center;padding-top:6mm"><img src="${logo}" style="height:13mm"></div>` : '<span></span>',
    // The serverless browser has no Hebrew font of its own, so the footer carries one too.
    footerTemplate: `<style>@font-face{font-family:'Simpler';src:url(${fontRegular}) format('woff2')}</style><div dir="rtl" style="width:100%;font-family:'Simpler',Arial;font-size:7.5pt;color:#777;padding:0 16mm;display:flex;justify-content:space-between"><span>${esc(def.company.footer)}</span><span>עמוד <span class="pageNumber"></span> מתוך <span class="totalPages"></span></span></div>`,
  })
}
