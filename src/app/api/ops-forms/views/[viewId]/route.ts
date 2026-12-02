import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { deleteOpsView, updateOpsView } from '@/server/ops-forms/views'

export async function PATCH(request: Request, context: { params: Promise<{ viewId: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { viewId } = await context.params
    const result = await updateOpsView(session, viewId, ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>)
    return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: result.message } }, { status: 403 })
  } catch (error) {
    return templateFailure(error)
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ viewId: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { viewId } = await context.params
    return (await deleteOpsView(session, viewId)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: 'אפשר למחוק רק תצוגה שיצרתם (או כמנהל).' } }, { status: 403 })
  } catch (error) {
    return templateFailure(error)
  }
}
