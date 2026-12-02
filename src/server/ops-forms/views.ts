import { and, asc, eq, inArray, or } from 'drizzle-orm'
import { cleanViewDefinition, type OpsViewDefinition } from '@/lib/ops-views'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'

/**
 * Saved views of the operations list. They live with the saved reports (same
 * table, entity 'ops_view'): a name over a definition, the owner's alone or
 * shared with the team. A shared view is changed or deleted only by its owner
 * or an admin; anyone may save a copy of it as their own.
 */
export const OPS_VIEW_ENTITY = 'ops_view'
const UUID = /^[0-9a-f-]{36}$/i

export type OpsView = { id: string; name: string; definition: OpsViewDefinition; shared: boolean; ownerName: string | null; canEdit: boolean }

const view = (row: typeof schema.savedReports.$inferSelect, ownerName: string | null, session: StaffSession): OpsView => ({
  id: row.id,
  name: row.name,
  definition: cleanViewDefinition(row.definition),
  shared: row.shared,
  ownerName,
  canEdit: row.ownerUserId === session.userId || session.isAdmin,
})

const visible = (session: StaffSession) =>
  and(eq(schema.savedReports.organizationId, session.organizationId), eq(schema.savedReports.entity, OPS_VIEW_ENTITY), or(eq(schema.savedReports.ownerUserId, session.userId), eq(schema.savedReports.shared, true)))

export async function listOpsViews(session: StaffSession): Promise<OpsView[]> {
  const db = getDb()
  const rows = await db.select().from(schema.savedReports).where(visible(session)).orderBy(asc(schema.savedReports.createdAt))
  const ownerIds = [...new Set(rows.map((r) => r.ownerUserId))]
  const owners = ownerIds.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, ownerIds)) : []
  return rows.map((r) => view(r, owners.find((o) => o.id === r.ownerUserId)?.name ?? null, session))
}

const cleanName = (raw: unknown) => (typeof raw === 'string' ? raw.trim().slice(0, 60) : '')

export async function createOpsView(session: StaffSession, input: { name?: unknown; definition?: unknown; shared?: unknown }): Promise<{ ok: true; view: OpsView } | { ok: false; message: string }> {
  const name = cleanName(input.name)
  if (!name) return { ok: false, message: 'תנו לתצוגה שם.' }
  const [row] = await getDb()
    .insert(schema.savedReports)
    .values({ organizationId: session.organizationId, ownerUserId: session.userId, name, entity: OPS_VIEW_ENTITY, definition: cleanViewDefinition(input.definition), shared: input.shared !== false })
    .returning()
  return { ok: true, view: view(row, session.name, session) }
}

async function editable(session: StaffSession, id: string) {
  if (!UUID.test(id)) return null
  const [row] = await getDb().select().from(schema.savedReports).where(and(eq(schema.savedReports.id, id), visible(session))).limit(1)
  return row && (row.ownerUserId === session.userId || session.isAdmin) ? row : null
}

export async function updateOpsView(session: StaffSession, id: string, patch: { name?: unknown; definition?: unknown; shared?: unknown }): Promise<{ ok: true } | { ok: false; message: string }> {
  const row = await editable(session, id)
  if (!row) return { ok: false, message: 'אפשר לשנות רק תצוגה שיצרתם (או כמנהל). שמרו אותה כתצוגה חדשה.' }
  const set: Partial<typeof schema.savedReports.$inferInsert> = { updatedAt: new Date() }
  if (patch.name !== undefined) {
    const name = cleanName(patch.name)
    if (!name) return { ok: false, message: 'תנו לתצוגה שם.' }
    set.name = name
  }
  if (patch.definition !== undefined) set.definition = cleanViewDefinition(patch.definition)
  if (patch.shared !== undefined) set.shared = patch.shared === true
  await getDb().update(schema.savedReports).set(set).where(eq(schema.savedReports.id, row.id))
  return { ok: true }
}

export async function deleteOpsView(session: StaffSession, id: string): Promise<boolean> {
  const row = await editable(session, id)
  if (!row) return false
  await getDb().delete(schema.savedReports).where(eq(schema.savedReports.id, row.id))
  return true
}
