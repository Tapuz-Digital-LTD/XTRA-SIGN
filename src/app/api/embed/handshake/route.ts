import { NextResponse } from 'next/server'
import { finishHandshake, startHandshake } from '@/server/embed/handshake'
import { CsrfError, assertSameOrigin } from '@/server/http/csrf'
import { consume } from '@/server/http/rate-limit'
import { clientIp } from '@/server/log'

/** Opening XTRA Sign inside the CRM without a login: ask for a nonce, then say it has been written. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const limit = await consume('embedHandshake', `ip:${clientIp(request) ?? 'unknown'}`)
    if (!limit.allowed) return NextResponse.json({ error: { message: 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.' } }, { status: 429 })

    if (body?.step === 'start') return NextResponse.json(await startHandshake())
    if (body?.step === 'finish') {
      const result = await finishHandshake(body.nonce, { name: body.userName, email: body.userEmail })
      return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: result.message } }, { status: 401 })
    }
    return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
  } catch (error) {
    if (error instanceof CsrfError) return NextResponse.json({ error: { message: 'הבקשה נדחתה.' } }, { status: 403 })
    throw error
  }
}
