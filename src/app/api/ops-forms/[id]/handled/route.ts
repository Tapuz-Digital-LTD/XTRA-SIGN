import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { setHandled } from '@/server/ops-forms/ops-forms'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as { handled?: unknown } | null
    if (typeof body?.handled !== 'boolean') return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const ok = await setHandled(session, (await context.params).id, body.handled)
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: 'הטופס לא נמצא.' } }, { status: 404 })
  } catch (error) {
    return templateFailure(error)
  }
}
