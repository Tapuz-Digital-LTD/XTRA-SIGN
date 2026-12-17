import { NextResponse } from 'next/server'
import { signInvite } from '@/server/contracts/invites'
import { consume } from '@/server/http/rate-limit'
import { clientIp, log } from '@/server/log'

/**
 * Signing through a private link. The link is the credential: it was sent to
 * the supplier's own phone and email. Only the editable steps are read from
 * the request; the items and the terms are the ones the staff member set.
 */
const MAX_BODY = 600_000

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 })
  const ip = clientIp(request)
  const gate = await consume('contractSign', ip ? `ip:${ip}` : `invite:${token.slice(0, 64)}`)
  if (!gate.allowed) return NextResponse.json({ error: { message: 'יותר מדי ניסיונות ברצף. נסו שוב בעוד כמה דקות.' } }, { status: 429, headers: { 'Retry-After': String(gate.retryAfter) } })
  const raw = await request.text().catch(() => '')
  if (raw.length > MAX_BODY) return NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 })
  let body: unknown = null
  try {
    body = JSON.parse(raw)
  } catch {}
  if (!body || typeof body !== 'object') return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })

  try {
    const result = await signInvite(token, body as Record<string, unknown>, { ip, userAgent: request.headers.get('user-agent') })
    if (result.ok) return NextResponse.json({ token: result.token })
    if (result.reason === 'not_found') return NextResponse.json({ error: { message: 'הקישור לא נמצא.' } }, { status: 404 })
    if (result.reason === 'closed') return NextResponse.json({ error: { message: 'הקישור הזה כבר לא פעיל. ייתכן שההסכם כבר נחתם.' } }, { status: 409 })
    return NextResponse.json({ error: { message: 'נשארו פרטים לתקן.' }, step: result.step, errors: result.errors }, { status: 422 })
  } catch (error) {
    log.error('contract invite sign failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: { message: 'החתימה לא נשמרה בגלל תקלה. נסו שוב בעוד רגע — שום דבר לא נמחק מהטופס.' } }, { status: 500 })
  }
}
