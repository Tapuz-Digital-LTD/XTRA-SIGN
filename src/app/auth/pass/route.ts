import { NextResponse } from 'next/server'
import { redeemDashboardPass } from '@/server/embed/handshake'
import { publicBaseUrl } from '@/server/http/public-url'

/** The new tab opened from the CRM: trades the one-time pass for a dashboard session, then shows the page asked for. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const to = params.get('to') ?? '/'
  const safe = /^\/(?!\/)[\w\-/?=&.%]*$/.test(to) ? to : '/'
  const ok = await redeemDashboardPass(params.get('t'))
  const response = NextResponse.redirect(new URL(ok ? safe : '/login', publicBaseUrl()), 303)
  // The pass is in this address: it must not travel on as a referrer.
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}
