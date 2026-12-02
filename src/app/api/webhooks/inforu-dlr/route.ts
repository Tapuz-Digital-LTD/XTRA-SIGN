import { NextResponse } from 'next/server'
import { parseDeliveryReport, recordDeliveryReport, verifyDeliveryReport } from '@/server/notifications/delivery-report'

/**
 * InforU's report on one SMS. Called by InforU's servers, not a browser: no
 * session and no origin check; the signed address is the credential. Always
 * answered 200 once the signature holds, so a report is not retried forever
 * over something we cannot fix.
 */
async function handle(request: Request) {
  const url = new URL(request.url)
  const sendId = url.searchParams.get('id')
  if (!verifyDeliveryReport(sendId, url.searchParams.get('sig'))) return NextResponse.json({ ok: false }, { status: 403 })
  const body = request.method === 'POST' ? (await request.text().catch(() => '')).slice(0, 20_000) : url.search
  await recordDeliveryReport(sendId!, parseDeliveryReport(body))
  return NextResponse.json({ ok: true })
}

export const POST = handle
export const GET = handle
