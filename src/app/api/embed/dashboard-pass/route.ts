import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { issueDashboardPass } from '@/server/embed/handshake'
import { assertSameOrigin } from '@/server/http/csrf'
import { publicBaseUrl } from '@/server/http/public-url'
import { templateFailure } from '@/server/http/template-errors'

/** The CRM panel's "open the full XTRA Sign": a one-time link that signs the new tab in. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as { to?: unknown } | null
    // Only a path of our own: never a way to send someone elsewhere.
    const to = typeof body?.to === 'string' && /^\/(?!\/)[\w\-/?=&.%]*$/.test(body.to) ? body.to : '/'
    const pass = await issueDashboardPass(session.userId)
    return NextResponse.json({ url: `${publicBaseUrl()}/auth/pass?t=${encodeURIComponent(pass)}&to=${encodeURIComponent(to)}` })
  } catch (error) {
    return templateFailure(error)
  }
}
