import { describe, expect, it } from 'vitest'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import { listSavedReports } from '@/server/reports/engine/saved'
import { createOpsView, deleteOpsView, listOpsViews, updateOpsView } from '../views'

const db = getDb()
async function people() {
  const [org] = await db.insert(schema.organizations).values({ name: `Views ${crypto.randomUUID().slice(0, 6)}` }).returning({ id: schema.organizations.id })
  const make = async (name: string, isAdmin = false): Promise<StaffSession> => {
    const email = `${crypto.randomUUID().slice(0, 8)}@xtra.test`
    const [u] = await db.insert(schema.users).values({ organizationId: org.id, email, name, phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, isAdmin }).returning({ id: schema.users.id })
    return { userId: u.id, organizationId: org.id, email, name, isAdmin }
  }
  return { bar: await make('בר'), shiran: await make('שירן'), admin: await make('מנהל', true) }
}

describe('saved views of the operations list', () => {
  it('shared by default; personal stays personal; only the owner or an admin changes one; never shown as a report', async () => {
    const { bar, shiran, admin } = await people()
    const shared = await createOpsView(bar, { name: 'לקוחות בר', definition: { columns: ['customer', 'manager'], filters: { managers: ['בר שמיר'] } } })
    const mine = await createOpsView(bar, { name: 'שלי בלבד', definition: {}, shared: false })
    if (!shared.ok || !mine.ok) throw new Error('not saved')
    expect(shared.view).toMatchObject({ shared: true, canEdit: true, definition: { columns: ['customer', 'manager'], filters: { managers: ['בר שמיר'] } } })

    expect((await listOpsViews(shiran)).map((v) => [v.name, v.canEdit])).toEqual([['לקוחות בר', false]])
    expect((await listOpsViews(bar)).map((v) => v.name)).toEqual(['לקוחות בר', 'שלי בלבד'])

    expect((await updateOpsView(shiran, shared.view.id, { name: 'גנוב' })).ok).toBe(false)
    expect(await deleteOpsView(shiran, shared.view.id)).toBe(false)
    expect(await updateOpsView(admin, shared.view.id, { name: 'לקוחות בר שמיר' })).toEqual({ ok: true })
    expect((await listOpsViews(shiran))[0].name).toBe('לקוחות בר שמיר')
    expect(await createOpsView(bar, { name: '  ' })).toMatchObject({ ok: false })

    expect((await listSavedReports(bar)).map((r) => r.name)).toEqual([])
    expect(await deleteOpsView(bar, mine.view.id)).toBe(true)
  })
})
