import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { createForm } from '@/server/contracts/forms'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'

/** A new agreement, blank or copied from another. Administrators only: an agreement's text binds the company. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    if (!session.isAdmin) return NextResponse.json({ error: { message: 'רק מנהל מערכת יכול ליצור הסכם.' } }, { status: 403 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const result = await createForm(session, body ?? {})
    return result.ok ? NextResponse.json({ form: result.form }) : NextResponse.json({ error: { message: result.message } }, { status: 422 })
  } catch (error) {
    return templateFailure(error)
  }
}
