import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { ensureSupplier } from '@/server/embed/supplier'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { cleanRef } from '@/server/ops-forms/ops-forms'

/** The first opening of a supplier card the import has not seen yet: bring that one supplier over. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as { ref?: unknown; claimed?: Record<string, unknown> } | null
    const ref = cleanRef(body?.ref)
    if (!ref) return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const result = await ensureSupplier(session, ref, body?.claimed ?? {})
    return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: result.message } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}
