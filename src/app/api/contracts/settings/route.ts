import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { saveOfficeEmail } from '@/server/contracts/notify'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = ((await request.json().catch(() => null)) ?? {}) as { officeEmail?: unknown }
    const saved = await saveOfficeEmail(session.organizationId, typeof body.officeEmail === 'string' ? body.officeEmail : '')
    return saved.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: saved.message } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}
