import { getDb, schema } from '@/server/db'

/**
 * The one XTRA Sign organisation the Fireberry account belongs to. The API key
 * is global, so anything that reads or writes the CRM on someone's behalf
 * checks first that they are in this organisation. Named explicitly with
 * FIREBERRY_SIGN_ORGANIZATION_ID once there is more than one.
 */
export async function crmOrganization(): Promise<string | null> {
  if (process.env.FIREBERRY_SIGN_ORGANIZATION_ID) return process.env.FIREBERRY_SIGN_ORGANIZATION_ID
  const rows = await getDb().select({ id: schema.organizations.id }).from(schema.organizations).limit(2)
  return rows.length === 1 ? rows[0].id : null
}
