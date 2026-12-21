import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { previewInvite } from '@/server/contracts/invites'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { cleanRef } from '@/server/ops-forms/ops-forms'

/** The page and the message a supplier would get, before sending. Stores nothing and sends nothing. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const ref = cleanRef(body?.ref)
    if (!body || !ref) return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const result = await previewInvite(session, ref, body)
    return result.ok ? NextResponse.json(result.preview) : NextResponse.json({ error: { message: result.message }, errors: result.errors }, { status: 422 })
  } catch (error) {
    return templateFailure(error)
  }
}
