import FireberryClientSDK from '@fireberry/sdk/client'
import { mountPanel } from './shell.js'

const QUOTE = 13
const CONTACT = 2
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null)
const list = (...values) => [...new Set(values.map(text).filter(Boolean))]

const client = new FireberryClientSDK()

async function one(objectType, idField, id, fields) {
  const result = await client.api.v3.query({ objectType, fields: fields.map((name) => ({ name })), filter: [{ type: 'AND', conditions: [{ fieldName: idField, operator: 'eq', value: id }] }], pageSize: 1 })
  const body = result?.data
  const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []
  return rows[0] ?? null
}

/** What a quote already knows about the customer: the account, the order number, and the follow-up contact. */
async function quotePrefill(recordId) {
  const quote = await one(QUOTE, 'crmorderid', recordId, ['crmordernumber', 'accountid', 'companyname', 'telephone', 'emailaddress', 'pcfsystemfield63'])
  if (!quote) return undefined
  const contact = quote.pcfsystemfield63 ? await one(CONTACT, 'contactid', quote.pcfsystemfield63, ['fullname', 'mobilephone1', 'telephone1', 'emailaddress1']).catch(() => null) : null
  return {
    customerName: text(quote.accountidname) ?? text(quote.companyname),
    orderNumber: quote.crmordernumber != null ? String(quote.crmordernumber) : null,
    contactName: text(contact?.fullname) ?? text(quote.pcfsystemfield63name),
    phones: list(contact?.mobilephone1, quote.telephone, contact?.telephone1),
    emails: list(contact?.emailaddress1, quote.emailaddress),
  }
}

mountPanel(document.getElementById('root'), import.meta.env.VITE_SIGN_URL, {
  async context() {
    await client.initializeContext()
    const { user, record } = client.context ?? {}
    const recordId = record?.id ?? null
    const objectType = record?.type != null ? Number(record.type) : null
    const prefill = recordId && objectType === QUOTE ? await quotePrefill(recordId).catch(() => undefined) : undefined
    return { recordId, objectType, userName: user?.fullName ?? null, prefill }
  },
  /** A record in the CRM, opened in place: the CRM's own navigation, no reload. */
  navigate: (objectType, recordId) => client.system.navigation.goToRecord(objectType, recordId),
  /** XTRA Sign's nonce, written as a record of our own small object. The CRM stamps it with who is signed in; that stamp is the proof. */
  async prove(objectType, nonce) {
    if (!objectType) return { ok: false, error: 'missing_object' }
    const result = await client.api.create(objectType, { name: nonce })
    // Fireberry's own refusal, word for word: most often the user's role may not create records in the proof object.
    return result?.success === false ? { ok: false, error: String(result?.error?.data?.Message ?? result?.error?.statusText ?? 'create_failed').slice(0, 200) } : { ok: true }
  },
})
