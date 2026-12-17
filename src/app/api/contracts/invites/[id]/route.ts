import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { cancelInvite, remindInvite } from '@/server/contracts/invites'
import { assertSameOrigin } from '@/server/http/csrf'
import { consume } from '@/server/http/rate-limit'
import { templateFailure } from '@/server/http/template-errors'

/** A private link that is still open: remind the supplier, or cancel it. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { id } = await context.params
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null
    if (body?.action === 'cancel') {
      return (await cancelInvite(session, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: 'הקישור כבר לא פתוח.' } }, { status: 409 })
    }
    if (body?.action === 'remind') {
      const gate = await consume('contractAccess', `remind:${session.userId}`)
      if (!gate.allowed) return NextResponse.json({ error: { message: 'יותר מדי תזכורות ברצף. נסו שוב בעוד כמה דקות.' } }, { status: 429 })
      const result = await remindInvite(session, id)
      return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: result.message } }, { status: 422 })
    }
    return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}
