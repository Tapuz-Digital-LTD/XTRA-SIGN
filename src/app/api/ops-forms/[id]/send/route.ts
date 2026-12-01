import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { sendOpsForm } from '@/server/ops-forms/ops-forms'

const status = (state: string) => (state === 'cooldown' || state === 'suppressed' ? 409 : state === 'rate_limited' ? 429 : state === 'forbidden' ? 403 : state === 'not_found' ? 404 : 400)

/** One send to one address: the first send, or a reminder. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as { channel?: unknown; to?: unknown; attemptKey?: unknown; reminder?: unknown; force?: unknown } | null
    const channel = body?.channel
    if (channel !== 'sms' && channel !== 'email' && channel !== 'whatsapp') return NextResponse.json({ error: { message: 'בחרו איך לשלוח.' } }, { status: 400 })
    const result = await sendOpsForm(session, (await context.params).id, channel, {
      to: typeof body?.to === 'string' ? body.to : null,
      attemptKey: typeof body?.attemptKey === 'string' ? body.attemptKey : null,
      reminder: body?.reminder === true,
      force: body?.force === true,
    })
    if (result.ok) return NextResponse.json(result)
    return NextResponse.json({ error: { message: result.message }, state: result.state }, { status: status(result.state), headers: result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : undefined })
  } catch (error) {
    return templateFailure(error)
  }
}
