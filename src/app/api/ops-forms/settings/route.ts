import { NextResponse } from 'next/server'
import { requireSession } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { getOpsConfig, saveOpsConfig } from '@/server/ops-forms/ops-forms'

export async function GET() {
  try {
    const session = await requireSession()
    return NextResponse.json(await getOpsConfig(session.organizationId))
  } catch (error) {
    return templateFailure(error)
  }
}

export async function PUT(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireSession()
    if (!session.isAdmin) return NextResponse.json({ error: { message: 'רק מנהל יכול לשנות את טופס ברירת המחדל.' } }, { status: 403 })
    const body = (await request.json().catch(() => null)) as { questions?: unknown; recipients?: unknown } | null
    const result = await saveOpsConfig(session, body ?? {})
    if (!result.ok) return NextResponse.json({ error: { message: result.message } }, { status: 400 })
    return NextResponse.json({ ok: true, ...(await getOpsConfig(session.organizationId)) })
  } catch (error) {
    return templateFailure(error)
  }
}
