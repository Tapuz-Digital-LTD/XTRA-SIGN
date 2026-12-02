import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { createOpsView, listOpsViews } from '@/server/ops-forms/views'

export async function GET() {
  try {
    return NextResponse.json({ views: await listOpsViews(await requireStaff()) })
  } catch (error) {
    return templateFailure(error)
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const result = await createOpsView(session, ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>)
    return result.ok ? NextResponse.json(result) : NextResponse.json({ error: { message: result.message } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}
