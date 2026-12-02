import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDb, schema } from '@/server/db'
import { humanize } from '@/server/messaging/dispatch'
import { deliveryReportUrl, parseDeliveryReport, recordDeliveryReport, verifyDeliveryReport } from '../delivery-report'

const db = getDb()
afterEach(() => vi.unstubAllEnvs())

describe('SMS delivery reports', () => {
  it('reads the status and reason whatever shape the report comes in', () => {
    expect(parseDeliveryReport('{"PhoneNumber":"0501234567","Status":-4,"StatusDescription":"Blocked","CustomerMessageId":"x"}')).toEqual({ status: -4, reason: 'Blocked' })
    expect(parseDeliveryReport('PhoneNumber=0501234567&Status=2&StatusDescription=Delivered')).toEqual({ status: 2, reason: 'Delivered' })
    expect(parseDeliveryReport('<Notification><Status>-2</Status><StatusDescription>Not delivered</StatusDescription></Notification>')).toEqual({ status: -2, reason: 'Not delivered' })
    expect(parseDeliveryReport('nothing here').status).toBeNull()
  })

  it('accepts only its own signed address', () => {
    vi.stubEnv('SIGN_SECRETS_KEY', 'k'.repeat(64))
    vi.stubEnv('SIGN_PUBLIC_URL', 'https://sign.test')
    const id = crypto.randomUUID()
    const url = new URL(deliveryReportUrl(id)!)
    expect(verifyDeliveryReport(url.searchParams.get('id'), url.searchParams.get('sig'))).toBe(true)
    expect(verifyDeliveryReport(crypto.randomUUID(), url.searchParams.get('sig'))).toBe(false)
    expect(verifyDeliveryReport(id, 'forged')).toBe(false)
    // Nowhere to report to on a laptop.
    vi.stubEnv('SIGN_PUBLIC_URL', 'http://localhost:3000')
    expect(deliveryReportUrl(id)).toBeUndefined()
  })

  it('turns an accepted send into a failure with its reason, and leaves a delivered one alone', async () => {
    const [org] = await db.insert(schema.organizations).values({ name: `DLR ${crypto.randomUUID().slice(0, 6)}` }).returning({ id: schema.organizations.id })
    const send = async () => (await db.insert(schema.messageSends).values({ organizationId: org.id, channel: 'sms', event: 'ops_form', recipient: '+972501234567', body: 'x', ok: true }).returning({ id: schema.messageSends.id }))[0].id
    const blocked = await send()
    const fine = await send()
    expect(await recordDeliveryReport(blocked, { status: -4, reason: 'Blocked' })).toBe('not_delivered')
    expect(await recordDeliveryReport(fine, { status: 2, reason: null })).toBe('ignored')
    const rows = await db.select({ id: schema.messageSends.id, ok: schema.messageSends.ok, error: schema.messageSends.error }).from(schema.messageSends).where(eq(schema.messageSends.organizationId, org.id))
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]))
    expect(byId[blocked]).toMatchObject({ ok: false })
    expect(humanize(byId[blocked].error)).toMatch(/חסם/)
    expect(byId[fine]).toMatchObject({ ok: true, error: null })
  })
})
