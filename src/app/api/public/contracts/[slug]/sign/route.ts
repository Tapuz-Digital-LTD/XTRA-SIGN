import { NextResponse } from 'next/server'
import { consume } from '@/server/http/rate-limit'
import { signContract } from '@/server/contracts/contracts'
import { clientIp, log } from '@/server/log'

/**
 * Signing an agreement from its public link. No session and no code: the link
 * opens an empty form, so a forged request can only sign an agreement in the
 * forger's own name. What bounds it is the per-IP limit, since every signing
 * renders a PDF.
 */
const MAX_BODY = 600_000

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 })
  const ip = clientIp(request)
  const gate = await consume('contractSign', ip ? `ip:${ip}` : `slug:${slug.slice(0, 64)}`)
  if (!gate.allowed) return NextResponse.json({ error: { message: 'יותר מדי חתימות ברצף. נסו שוב בעוד כמה דקות.' } }, { status: 429, headers: { 'Retry-After': String(gate.retryAfter) } })
  const raw = await request.text().catch(() => '')
  if (raw.length > MAX_BODY) return NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 })
  let body: unknown = null
  try {
    body = JSON.parse(raw)
  } catch {}
  if (!body || typeof body !== 'object') return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })

  try {
    const result = await signContract(slug, body as Record<string, unknown>, { ip, userAgent: request.headers.get('user-agent') })
    if (result.ok) return NextResponse.json({ token: result.token, agentKey: result.agentKey })
    if (result.reason === 'not_found') return NextResponse.json({ error: { message: 'הקישור לא נמצא.' } }, { status: 404 })
    return NextResponse.json({ error: { message: 'נשארו פרטים לתקן.' }, step: result.step, errors: result.errors }, { status: 422 })
  } catch (error) {
    log.error('contract sign failed', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: { message: 'החתימה לא נשמרה בגלל תקלה. נסו שוב בעוד רגע — שום דבר לא נמחק מהטופס.' } }, { status: 500 })
  }
}
