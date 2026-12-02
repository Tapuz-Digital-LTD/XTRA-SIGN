import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { setStage } from '@/server/ops-forms/ops-forms'

/** The team marks its stage on a form ("נראות נשלחה"…), or `stageId: null` to go back to "הושלם". */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as { stageId?: unknown } | null
    const stageId = body?.stageId === null ? null : typeof body?.stageId === 'string' ? body.stageId : undefined
    if (stageId === undefined) return NextResponse.json({ error: { message: 'חסר שלב.' } }, { status: 400 })
    const result = await setStage(session, id, stageId)
    return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: result.message } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}
