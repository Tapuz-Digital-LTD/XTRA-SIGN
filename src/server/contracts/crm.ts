import { eq } from 'drizzle-orm'
import { byRole, type ContractDefinition, type ContractValues, type ItemRow } from '@/lib/contracts/definition'
import { FireberryProvider } from '@/server/crm/fireberry'
import { crmOrganization } from '@/server/crm/organization'
import { getDb, schema } from '@/server/db'
import { log } from '@/server/log'
import { getStorage } from '@/server/storage/blob'

/**
 * "Save to Fireberry" for a signed agreement whose definition says
 * 'supplier-quote':
 *
 *   1. the supplier (object 1000): found by ח.פ, else created and owned by the
 *      agent. An existing card is never overwritten — only its empty fields
 *      are filled — and its status becomes "הסכם חתום";
 *   2. a quote (13) of type ספק, status אושרה, with the signing date and the
 *      agreement's term, and one line (17) per row of the items table;
 *   3. the PDF, attached to both the quote and the supplier.
 *
 * Every step records itself in `crm_state` before the next one starts, so a
 * failure half way resumes on retry instead of creating a second quote.
 */

const SUPPLIER = 1000
const QUOTE = 13
const QUOTE_LINE = 17
/** Fireberry's own catalogue rows the team already uses on supplier quotes. */
const PRODUCT_GIFTCARD = '61CB189D-A390-4F82-885B-99FC9263BBC2'
const PRODUCT_ITEM = 'AE488574-9BCE-4A7C-A8F6-41A987CFE006'
const QUOTE_TYPE_SUPPLIER = 2
const QUOTE_APPROVED = 4
const SUPPLIER_SIGNED = 3
const TAX_BEFORE = 1
const TAX_INCLUDED_NO = 2

export type CrmClient = Pick<FireberryProvider, 'isConfigured' | 'queryRecords' | 'createRecord' | 'updateRecord' | 'getRecord' | 'uploadFile'>

export type CrmState = { supplierId?: string; createdSupplier?: boolean; fromInvite?: boolean; supplierUpdated?: boolean; quoteId?: string; items?: boolean; quoteFile?: boolean; supplierFile?: boolean }

export type CrmSaveResult = { ok: true; supplierId: string; quoteId: string; createdSupplier: boolean } | { ok: false; message: string }

const dateOnly = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
const quoted = (v: string) => v.replace(/'/g, "''")

/** The supplier card's fields, from the agreement's roles. */
function supplierFields(def: ContractDefinition, values: ContractValues): Record<string, string> {
  const role = (r: Parameters<typeof byRole>[2]) => byRole(def, values, r)
  const [first, ...rest] = role('contactName').split(/\s+/)
  const discount = values.__discount ?? ''
  return Object.fromEntries(
    Object.entries({
      name: role('businessName'),
      pcfsystemfield109: role('businessName'),
      pcfvatid: role('taxId').replace(/\D/g, ''),
      pcfstreet: role('address'),
      pcfcity: role('city'),
      pcfsystemfield100: first ?? '',
      pcfsystemfield101: rest.join(' '),
      pcfsystemfield104: role('mobile'),
      pcfsystemfield103: role('email'),
      pcfsystemfield113: role('paymentTerms'),
      pcfsystemfield114: discount,
      pcfsystemfield119: values[`${allBankKey(def)}Name`] ?? '',
      pcfsystemfield120: role('branchNumber'),
      pcfsystemfield121: role('accountName'),
      pcfsystemfield122: role('accountNumber'),
    }).filter(([, v]) => v),
  )
}

function allBankKey(def: ContractDefinition): string {
  for (const step of def.steps) for (const s of step.sections) if (s.kind === 'fields') for (const f of s.fields) if (f.type === 'bank') return f.key
  return 'bank'
}

function lineFields(row: ItemRow, quoteId: string, order: number): Record<string, string | number> {
  if (row.kind === 'discount') {
    return {
      crmorderid: quoteId,
      productid: PRODUCT_GIFTCARD,
      productname: row.name || 'שובר / גיפטקארד תו כספי',
      description: [`${row.discountPct}%`, row.details].filter(Boolean).join(' · '),
      pcfcurrency: '%',
      tax: TAX_BEFORE,
      itemorder: order,
    }
  }
  return {
    crmorderid: quoteId,
    productid: PRODUCT_ITEM,
    productname: row.name,
    description: [row.name, row.details].filter(Boolean).join(' · '),
    ...(row.listPrice ? { itemprice: Number(row.listPrice) } : {}),
    pcfsystemfield104: Number(row.netPrice),
    pcfcurrency: '₪',
    tax: TAX_BEFORE,
    itemorder: order,
  }
}

export async function saveContractToCrm(contractId: string, crm: CrmClient = new FireberryProvider()): Promise<CrmSaveResult> {
  const db = getDb()
  const [row] = await db
    .select({ c: schema.contracts, agentCrmUser: schema.contractAgents.crmUserId })
    .from(schema.contracts)
    .leftJoin(schema.contractAgents, eq(schema.contractAgents.id, schema.contracts.agentId))
    .where(eq(schema.contracts.id, contractId))
    .limit(1)
  if (!row) return { ok: false, message: 'ההסכם לא נמצא.' }
  const c = row.c
  const def = c.definition as ContractDefinition
  if (def.crm !== 'supplier-quote') return { ok: false, message: 'ההסכם הזה לא מוגדר לשמירה ב-Fireberry.' }
  if (!crm.isConfigured()) return { ok: false, message: 'החיבור ל-Fireberry אינו מוגדר.' }
  // The CRM key is global: only the organisation it belongs to writes into it.
  if ((await crmOrganization()) !== c.organizationId) return { ok: false, message: 'הארגון הזה אינו מחובר ל-Fireberry.' }

  const state: CrmState = { ...(c.crmState as CrmState) }
  const save = async (patch: Partial<CrmState>) => {
    Object.assign(state, patch)
    await db.update(schema.contracts).set({ crmState: state }).where(eq(schema.contracts.id, c.id))
  }
  const items = (c.items as ItemRow[]) ?? []
  const values = { ...(c.values as ContractValues), __discount: items.find((r) => r.kind === 'discount')?.discountPct ?? '' }
  const owner = row.agentCrmUser ?? null
  const fileName = `${def.title} - ${c.businessName ?? 'חתום'}.pdf`.replace(/[\\/:*?"<>|]/g, '')

  try {
    // 1. The supplier. A private link was sent from its card: the signer has just
    //    confirmed or corrected the details, so they replace what the card says.
    if (state.supplierId && state.fromInvite && !state.supplierUpdated) {
      await crm.updateRecord(SUPPLIER, state.supplierId, { ...supplierFields(def, values), pcfstatus: SUPPLIER_SIGNED })
      await save({ supplierUpdated: true })
    }
    if (!state.supplierId) {
      const fields = supplierFields(def, values)
      const taxId = fields.pcfvatid
      const found = taxId ? await crm.queryRecords({ objectType: SUPPLIER, fields: ['customobject1000id', ...Object.keys(fields)], pageNumber: 1, pageSize: 1, query: `(pcfvatid = '${quoted(taxId)}')` }) : { rows: [] }
      const existing = found.rows[0]
      if (existing && typeof existing.customobject1000id === 'string') {
        const empty = Object.fromEntries(Object.entries(fields).filter(([k]) => existing[k] == null || existing[k] === ''))
        await crm.updateRecord(SUPPLIER, existing.customobject1000id, { ...empty, pcfstatus: SUPPLIER_SIGNED })
        await save({ supplierId: existing.customobject1000id, createdSupplier: false })
      } else {
        const id = await crm.createRecord(SUPPLIER, { ...fields, pcfstatus: SUPPLIER_SIGNED, ...(owner ? { ownerid: owner } : {}) })
        if (!id) throw new Error('supplier create returned no id')
        await save({ supplierId: id, createdSupplier: true })
      }
    }

    // 2. The quote and its lines.
    if (!state.quoteId) {
      const term = new Date(c.signedAt)
      term.setFullYear(term.getFullYear() + 1)
      const id = await crm.createRecord(
        QUOTE,
        {
          pcfsuppliers: state.supplierId!,
          pcfsystemfield113: QUOTE_TYPE_SUPPLIER,
          statuscode: QUOTE_APPROVED,
          pcfsystemfield115: dateOnly(c.signedAt),
          pcfsystemfield109: dateOnly(c.signedAt),
          pcfsystemfield114: dateOnly(term),
          taxincludecode: TAX_INCLUDED_NO,
          description: [`${def.title} — נחתם דיגיטלית ב-XTRA Sign`, byRole(def, values, 'paymentTerms') ? `תנאי תשלום: ${byRole(def, values, 'paymentTerms')}` : null, c.signerName ? `חותם: ${c.signerName}` : null].filter(Boolean).join('\n'),
          ...(owner ? { ownerid: owner } : {}),
        },
        'crmorderid',
      )
      if (!id) throw new Error('quote create returned no id')
      await save({ quoteId: id })
    }
    if (!state.items) {
      for (const [i, item] of items.entries()) await crm.createRecord(QUOTE_LINE, lineFields(item, state.quoteId!, i + 1), 'crmorderitemid')
      await save({ items: true })
    }

    // 3. The PDF, on both records.
    const pdf = !state.quoteFile || !state.supplierFile ? await getStorage().get(c.pdfKey) : null
    if (!state.quoteFile) {
      const up = await crm.uploadFile({ target: { objectType: QUOTE, recordId: state.quoteId! }, filename: fileName, contentType: 'application/pdf', bytes: pdf! })
      if (!up.ok) throw new Error(up.message)
      await save({ quoteFile: true })
    }
    if (!state.supplierFile) {
      const up = await crm.uploadFile({ target: { objectType: SUPPLIER, recordId: state.supplierId! }, filename: fileName, contentType: 'application/pdf', bytes: pdf! })
      if (!up.ok) throw new Error(up.message)
      await save({ supplierFile: true })
    }

    await db.update(schema.contracts).set({ crmSupplierId: state.supplierId, crmQuoteId: state.quoteId, crmSavedAt: new Date(), crmError: null }).where(eq(schema.contracts.id, c.id))
    log.info('contract saved to crm', { contractId: c.id, supplierId: state.supplierId, quoteId: state.quoteId, createdSupplier: state.createdSupplier })
    return { ok: true, supplierId: state.supplierId!, quoteId: state.quoteId!, createdSupplier: Boolean(state.createdSupplier) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log.error('contract crm save failed', { contractId: c.id, state, error: message })
    await db.update(schema.contracts).set({ crmError: message.slice(0, 300) }).where(eq(schema.contracts.id, c.id))
    return { ok: false, message: 'השמירה ב-Fireberry לא הושלמה. אפשר לנסות שוב — מה שכבר נשמר לא ייווצר פעמיים.' }
  }
}
