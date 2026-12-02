import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { getDb, schema } from '@/server/db'
import { publicBaseUrl } from '@/server/http/public-url'
import { log } from '@/server/log'

/**
 * What became of an SMS after InforU accepted it.
 *
 * "Accepted" is not "delivered": a number on the provider's removal list, a
 * phone that is off, or a carrier filter all accept the message and then drop
 * it. InforU reports the outcome to the address given with each message; the
 * address carries the send's id and a signature, so a report can only ever
 * change the one send it was issued for.
 *
 * Only failures change anything: the send is marked not delivered, with the
 * reason, so the card says so instead of "נשלח". A delivered report is logged.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const NOT_DELIVERED = 'not_delivered'

function sign(sendId: string): string | null {
  const key = process.env.SIGN_SECRETS_KEY
  return key ? createHmac('sha256', key).update(`inforu-dlr:${sendId}`).digest('hex').slice(0, 40) : null
}

/** The address InforU reports to for one send, or nothing where it could not reach us (a laptop) or nothing could sign it. */
export function deliveryReportUrl(sendId: string): string | undefined {
  const base = publicBaseUrl()
  const sig = sign(sendId)
  if (!sig || !base.startsWith('https://') || !UUID.test(sendId)) return undefined
  return `${base}/api/webhooks/inforu-dlr?id=${sendId}&sig=${sig}`
}

export function verifyDeliveryReport(sendId: string | null, sig: string | null): boolean {
  if (!sendId || !sig || !UUID.test(sendId)) return false
  const expected = sign(sendId)
  if (!expected || expected.length !== sig.length) return false
  return timingSafeEqual(Buffer.from(expected), Buffer.from(sig))
}

/**
 * The status and reason, from whichever shape the report arrives in (JSON,
 * form fields or XML). InforU: 2 delivered, -2 not delivered, -4 blocked by
 * InforU, 6 clicked.
 */
export function parseDeliveryReport(body: string): { status: number | null; reason: string | null } {
  const status = /(?:^|[^A-Za-z])Status["']?\s*(?:[:=]|>)\s*["']?(-?\d+)/.exec(body)?.[1]
  const reason = /StatusDescription["']?\s*(?:[:=]|>)\s*["']?([^"'&<\r\n]{1,200})/.exec(body)?.[1]
  return { status: status === undefined ? null : Number(status), reason: reason ? decodeURIComponent(reason.replace(/\+/g, ' ')).trim() || null : null }
}

export async function recordDeliveryReport(sendId: string, report: { status: number | null; reason: string | null }): Promise<'not_delivered' | 'ignored'> {
  if (report.status === null || report.status >= 0) {
    log.info('sms delivery report', { sendId, status: report.status })
    return 'ignored'
  }
  await getDb()
    .update(schema.messageSends)
    .set({ ok: false, error: `${NOT_DELIVERED}:${report.status}:${report.reason ?? ''}`.slice(0, 300) })
    .where(and(eq(schema.messageSends.id, sendId), eq(schema.messageSends.channel, 'sms')))
  log.warn('sms not delivered', { sendId, status: report.status, reason: report.reason })
  return 'not_delivered'
}
