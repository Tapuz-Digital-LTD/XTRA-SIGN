import { NextResponse } from 'next/server'
import { consume, type LimitName } from '@/server/http/rate-limit'
import { clientIp } from '@/server/log'

/**
 * The few things every public operations-form route does first: refuse an
 * oversized body, count the request against the link, read the JSON.
 * No same-origin check — like the joining form, the visitor has no session
 * for a forged request to borrow; the link itself is the only credential.
 */
const MAX_BODY = 60_000

export async function publicBody(request: Request, token: string, limit: LimitName = 'opsFormSave'): Promise<{ body: Record<string, unknown> } | { response: NextResponse }> {
  const tooBig = { response: NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 }) }
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return tooBig
  const busy = (retryAfter: number) => ({ response: NextResponse.json({ error: { message: 'יותר מדי פעולות ברצף. נסו שוב בעוד רגע.' } }, { status: 429, headers: { 'Retry-After': String(retryAfter) } }) })
  // Per caller first, so guessing links cannot open a bucket per guess; then per link.
  const ip = clientIp(request)
  const perIp = ip ? await consume(limit, `ip:${ip}`) : null
  if (perIp && !perIp.allowed) return busy(perIp.retryAfter)
  const gate = await consume(limit, token.slice(0, 64))
  if (!gate.allowed) return busy(gate.retryAfter)
  // The header is the sender's word; the limit is on what actually arrived.
  const raw = await request.text().catch(() => '')
  if (raw.length > MAX_BODY) return tooBig
  let body: unknown = null
  try {
    body = JSON.parse(raw)
  } catch {}
  return { body: body && typeof body === 'object' ? (body as Record<string, unknown>) : {} }
}

/** `not_found` and `locked` in the words the customer's page shows. */
export function publicRefusal(reason: 'not_found' | 'locked'): NextResponse {
  return reason === 'locked'
    ? NextResponse.json({ error: { message: 'XTRA כבר התחילה לעבוד על ההזמנה, ולכן אי אפשר לשנות כאן. לשינוי, דברו איתנו.' }, locked: true }, { status: 409 })
    : NextResponse.json({ error: { message: 'הקישור לא נמצא.' } }, { status: 404 })
}
