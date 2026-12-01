import { NextResponse } from 'next/server'
import { consume, type LimitName } from '@/server/http/rate-limit'

/**
 * The few things every public operations-form route does first: refuse an
 * oversized body, count the request against the link, read the JSON.
 * No same-origin check — like the joining form, the visitor has no session
 * for a forged request to borrow; the link itself is the only credential.
 */
export async function publicBody(request: Request, token: string, limit: LimitName = 'opsFormSave'): Promise<{ body: Record<string, unknown> } | { response: NextResponse }> {
  if (Number(request.headers.get('content-length') ?? 0) > 60_000) return { response: NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 }) }
  const gate = await consume(limit, token.slice(0, 64))
  if (!gate.allowed) return { response: NextResponse.json({ error: { message: 'יותר מדי פעולות ברצף. נסו שוב בעוד רגע.' } }, { status: 429, headers: { 'Retry-After': String(gate.retryAfter) } }) }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  return { body: body && typeof body === 'object' ? body : {} }
}

/** `not_found` and `locked` in the words the customer's page shows. */
export function publicRefusal(reason: 'not_found' | 'locked'): NextResponse {
  return reason === 'locked'
    ? NextResponse.json({ error: { message: 'XTRA כבר התחילה לעבוד על ההזמנה, ולכן אי אפשר לשנות כאן. לשינוי, דברו איתנו.' }, locked: true }, { status: 409 })
    : NextResponse.json({ error: { message: 'הקישור לא נמצא.' } }, { status: 404 })
}
