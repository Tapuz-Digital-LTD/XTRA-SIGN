import { and, eq, isNull, sql } from 'drizzle-orm'
import { normalizeIsraeliPhone } from '@/lib/phone'
import type { StaffSession } from '@/server/auth/session'
import { FireberryProvider } from '@/server/crm/fireberry'
import { crmOrganization } from '@/server/crm/organization'
import { getDb, schema } from '@/server/db'
import { log } from '@/server/log'

/**
 * The supplier a CRM supplier card stands for.
 *
 * The nightly import usually has it already. A supplier created in the CRM
 * five minutes ago is not there yet, so the card's first opening brings that
 * one record over — read from the CRM by us, not taken from what the browser
 * says the card contains.
 */
const SUPPLIER_OBJECT = 1000
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)

export async function supplierByRecord(session: StaffSession, ref: string) {
  const c = schema.companies
  const [row] = await getDb()
    .select({ id: c.id, name: c.name, contactName: c.contactName, contactPhone: c.contactPhone, contactEmail: c.contactEmail })
    .from(c)
    // The nightly import stores the id as the CRM gave it; the panel may send it in another letter case.
    .where(and(eq(c.organizationId, session.organizationId), eq(c.crmObjectType, SUPPLIER_OBJECT), sql`lower(${c.crmRecordId}) = lower(${ref})`, isNull(c.deletedAt)))
    .limit(1)
  return row ?? null
}

export type SupplierClaim = { name?: unknown; contactName?: unknown; phone?: unknown; email?: unknown }

export async function ensureSupplier(session: StaffSession, ref: string, claimed: SupplierClaim = {}, crm: Pick<FireberryProvider, 'isConfigured' | 'getRecord'> = new FireberryProvider()): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const existing = await supplierByRecord(session, ref)
  if (existing) return { ok: true, id: existing.id }
  // The CRM key is global: only the CRM's own organisation may bring suppliers in from it.
  if ((await crmOrganization()) !== session.organizationId) return { ok: false, message: 'הארגון הזה אינו מחובר ל-Fireberry.' }
  // A supplier deleted here and opened again from its CRM card comes back, rather than colliding with its own old row.
  const c = schema.companies
  const [deleted] = await getDb()
    .update(c)
    .set({ deletedAt: null })
    .where(and(eq(c.organizationId, session.organizationId), eq(c.crmObjectType, SUPPLIER_OBJECT), sql`lower(${c.crmRecordId}) = lower(${ref})`))
    .returning({ id: c.id })
  if (deleted) return { ok: true, id: deleted.id }

  let values: { name: string | null; taxId?: string | null; contactName: string | null; contactPhone: string | null; contactEmail: string | null }
  if (crm.isConfigured()) {
    const record = await crm.getRecord(SUPPLIER_OBJECT, ref).catch((error) => {
      log.error('embed supplier: crm read failed', { ref, error: String(error) })
      return null
    })
    if (!record) return { ok: false, message: 'לא הצלחנו לקרוא את כרטיס הספק מ-Fireberry. נסו שוב בעוד רגע.' }
    // The same fields the nightly import reads (server/crm/sync.ts).
    values = {
      name: str(record.name),
      taxId: str(record.pcfvatid),
      contactName: str(record.pcfsystemfield100),
      contactPhone: str(record.pcfsystemfield104) ?? str(record.pcfsystemfield130) ?? str(record.pcfsystemfield127),
      contactEmail: str(record.pcfsystemfield125) ?? str(record.pcfsystemfield103),
    }
  } else if (process.env.NODE_ENV !== 'production') {
    // No CRM to ask on a laptop: the demo page's word is taken. Never in production.
    values = { name: str(claimed.name), contactName: str(claimed.contactName), contactPhone: str(claimed.phone), contactEmail: str(claimed.email) }
  } else {
    return { ok: false, message: 'החיבור ל-Fireberry אינו מוגדר. פנו למנהל המערכת.' }
  }
  if (!values.name) return { ok: false, message: 'לכרטיס הספק אין שם. השלימו אותו ב-Fireberry ונסו שוב.' }

  const [made] = await getDb()
    .insert(schema.companies)
    .values({ organizationId: session.organizationId, kind: 'supplier', crmRecordId: ref, crmObjectType: SUPPLIER_OBJECT, source: 'crm', crmSyncedAt: new Date(), ...values, name: values.name, contactPhone: values.contactPhone ? (normalizeIsraeliPhone(values.contactPhone) ?? values.contactPhone) : null })
    .onConflictDoNothing()
    .returning({ id: schema.companies.id })
  const company = made ?? (await supplierByRecord(session, ref))
  return company ? { ok: true, id: company.id } : { ok: false, message: 'הספק לא נשמר. נסו שוב.' }
}
