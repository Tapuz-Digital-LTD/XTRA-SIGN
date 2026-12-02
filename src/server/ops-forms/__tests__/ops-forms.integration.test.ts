import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_QUESTIONS } from '@/lib/ops-form'
import type { StaffSession } from '@/server/auth/session'
import { getDb, schema } from '@/server/db'
import { listGroups } from '@/server/groups/groups'
import { fakeStorage } from '@/test/fake-storage'
import { getStorage } from '@/server/storage/blob'
import {
  adoptOpsFile,
  createOpsForm,
  getOpsForm,
  listOpsForms,
  markOpened,
  pushCrmState,
  opsFileForDownload,
  presignOpsFile,
  publicOpsForm,
  rememberAccountManager,
  removeOpsFile,
  runOpsFormCron,
  saveAnswers,
  saveOpsConfig,
  sendOpsForm,
  setHandled,
  setStage,
  submitOpsForm,
  updateOpsForm,
} from '../ops-forms'

const db = getDb()
const DAY = 24 * 60 * 60_000
const delivered: { to: string; body: string }[] = []
const provider = async (m: { to: string; body: string }) => {
  delivered.push({ to: m.to, body: m.body })
  return { ok: true, providerMessageId: `p-${delivered.length}` }
}
const key = () => `k-${crypto.randomUUID()}`
const complete = { event_type: { value: 'פסח' }, distribution_date: { date: '2027-04-01', hour: '11:00' }, greeting: 'חג שמח', banners: { needed: 'yes', maker: 'xtra' } }

async function team(admin = false): Promise<StaffSession> {
  const [org] = await db.insert(schema.organizations).values({ name: `Ops ${crypto.randomUUID().slice(0, 8)}` }).returning({ id: schema.organizations.id })
  const email = `${crypto.randomUUID().slice(0, 8)}@xtra.test`
  const [u] = await db.insert(schema.users).values({ organizationId: org.id, email, name: 'מיכל', phone: `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, isAdmin: admin }).returning({ id: schema.users.id })
  return { userId: u.id, organizationId: org.id, email, name: 'מיכל', isAdmin: admin }
}

let session: StaffSession
beforeAll(async () => {
  session = await team()
})

async function newForm(input: Parameters<typeof createOpsForm>[1] = {}) {
  const created = await createOpsForm(session, { customerName: 'אלקטרה', orderNumber: '48213', contactName: 'דנה', phones: ['050-7000001'], emails: ['dana@electra.test'], ...input })
  if (!created.ok) throw new Error(created.message)
  return { id: created.id, token: created.link.split('/o/')[1], link: created.link }
}
const stateOf = async (id: string) => (await getOpsForm(session, id))!.state

describe('a form from creation to "handled"', () => {
  it('walks every state, and the customer sees only what is theirs', async () => {
    const f = await newForm()
    expect(await stateOf(f.id)).toBe('draft')

    const sms = await sendOpsForm(session, f.id, 'sms', { attemptKey: key(), provider })
    expect(sms.ok).toBe(true)
    expect(delivered.at(-1)).toMatchObject({ to: '+972507000001' })
    expect(delivered.at(-1)!.body).toContain(f.link)
    expect(await stateOf(f.id)).toBe('sent')

    await markOpened(f.token)
    expect(await stateOf(f.id)).toBe('opened')

    expect(await saveAnswers(f.token, { greeting: 'חג שמח' })).toEqual({ ok: true })
    const card = (await getOpsForm(session, f.id))!
    expect([card.state, card.progress]).toEqual(['filling', { done: 1, total: 4 }])

    expect(await submitOpsForm(f.token)).toMatchObject({ ok: false, reason: 'missing', missing: ['event_type', 'distribution_date', 'banners'] })
    await saveAnswers(f.token, complete)
    expect(await submitOpsForm(f.token)).toEqual({ ok: true })
    expect(await stateOf(f.id)).toBe('submitted')

    const view = (await publicOpsForm(f.token))!
    expect(view).toMatchObject({ customerName: 'אלקטרה', orderNumber: '48213', locked: false, unsentChanges: false })
    expect(view.questions.map((q) => q.id)).not.toContain('customerName')
    expect(JSON.stringify(view)).not.toMatch(/internalNote|"token"|storageKey/)

    const [bell] = await db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, session.organizationId), eq(schema.notifications.type, 'ops_form')))
    expect(bell).toMatchObject({ link: `/operations?form=${f.id}` })
    expect(bell.title).toContain('אלקטרה')

    expect(await setHandled(session, f.id, true)).toBe(true)
    expect(await stateOf(f.id)).toBe('handled')
    expect((await publicOpsForm(f.token))!.locked).toBe(true)
    expect(await saveAnswers(f.token, { greeting: 'אחרת' })).toEqual({ ok: false, reason: 'locked' })
    expect(await submitOpsForm(f.token)).toMatchObject({ ok: false, reason: 'locked' })

    await setHandled(session, f.id, false)
    expect(await saveAnswers(f.token, { greeting: 'אחרת' })).toEqual({ ok: true })
  })

  it('a correction after sending waits to be announced, once', async () => {
    const f = await newForm()
    await saveAnswers(f.token, complete)
    await submitOpsForm(f.token)
    const bells = () => db.select({ id: schema.notifications.id }).from(schema.notifications).where(and(eq(schema.notifications.organizationId, session.organizationId), eq(schema.notifications.link, `/operations?form=${f.id}`)))
    expect(await bells()).toHaveLength(1)

    await submitOpsForm(f.token) // a second press with nothing new says nothing
    expect(await bells()).toHaveLength(1)

    await saveAnswers(f.token, { greeting: 'נוסח מתוקן' })
    expect((await publicOpsForm(f.token))!.unsentChanges).toBe(true)
    expect((await getOpsForm(session, f.id))!.note).toBe('הלקוח תיקן אחרי השליחה')
    await submitOpsForm(f.token)
    expect(await bells()).toHaveLength(2)
    expect((await publicOpsForm(f.token))!.unsentChanges).toBe(false)
  })

  it('a correction the customer never sent is announced by the daily job', async () => {
    const f = await newForm()
    await saveAnswers(f.token, complete)
    await submitOpsForm(f.token)
    await saveAnswers(f.token, { greeting: 'שכחתי לשלוח' })
    expect((await runOpsFormCron()).updates).toBeGreaterThanOrEqual(1)
    expect((await publicOpsForm(f.token))!.unsentChanges).toBe(false)
  })
})

describe('details staff fill in ahead', () => {
  it('filled: locked, and the public link cannot change them', async () => {
    const f = await newForm()
    await saveAnswers(f.token, { customerName: 'חברה אחרת', orderNumber: '1' })
    expect(await getOpsForm(session, f.id)).toMatchObject({ customerName: 'אלקטרה', orderNumber: '48213' })
  })
  it('left empty: the customer is asked, and staff see the answer', async () => {
    const f = await newForm({ customerName: '', orderNumber: null })
    const view = (await publicOpsForm(f.token))!
    expect(view.questions.slice(0, 2).map((q) => q.id)).toEqual(['customerName', 'orderNumber'])
    await saveAnswers(f.token, { ...complete, customerName: 'מגדל ביטוח' })
    expect(await submitOpsForm(f.token)).toMatchObject({ ok: false, missing: ['orderNumber'] })
    expect((await getOpsForm(session, f.id))!.customerName).toBe('מגדל ביטוח')
  })
})

describe('questions', () => {
  it('a form keeps its own copy: later defaults do not reach it', async () => {
    const admin = await team(true)
    const before = await createOpsForm(admin, { phones: ['050-7000002'] })
    await saveOpsConfig(admin, { questions: DEFAULT_QUESTIONS.filter((q) => q.id !== 'greeting'), recipients: ['Ops@Xtra.test'] })
    const after = await createOpsForm(admin, { phones: ['050-7000003'] })
    if (!before.ok || !after.ok) throw new Error('create failed')
    expect((await getOpsForm(admin, before.id))!.questions.map((q) => q.id)).toContain('greeting')
    expect((await getOpsForm(admin, after.id))!.questions.map((q) => q.id)).not.toContain('greeting')
  })
  it('only an admin changes the defaults; a bad address is refused', async () => {
    await expect(saveOpsConfig(session, { questions: DEFAULT_QUESTIONS, recipients: [] })).rejects.toThrow()
    expect(await saveOpsConfig(await team(true), { questions: DEFAULT_QUESTIONS, recipients: ['not-an-email'] })).toMatchObject({ ok: false })
  })
  it('an answer to a question staff later switched off is kept and marked', async () => {
    const f = await newForm()
    await saveAnswers(f.token, { greeting: 'נשאר' })
    await updateOpsForm(session, f.id, { questions: DEFAULT_QUESTIONS.map((q) => (q.id === 'greeting' ? { ...q, enabled: false } : q)) })
    expect((await getOpsForm(session, f.id))!.answers.find((a) => a.id === 'greeting')).toMatchObject({ value: 'נשאר', removed: true })
    expect((await publicOpsForm(f.token))!.questions.map((q) => q.id)).not.toContain('greeting')
  })
})

describe('sending', () => {
  it('goes only to an address on the form, and says why when it cannot', async () => {
    const f = await newForm({ emails: [] })
    expect(await sendOpsForm(session, f.id, 'email', { provider })).toMatchObject({ ok: false, state: 'not_eligible' })
    expect(await sendOpsForm(session, f.id, 'sms', { to: '+972509999999', provider })).toMatchObject({ ok: false, state: 'not_eligible' })
  })
  it('a second manual reminder to the same number inside a day is held back', async () => {
    const f = await newForm()
    expect((await sendOpsForm(session, f.id, 'sms', { reminder: true, attemptKey: key(), provider })).ok).toBe(true)
    expect(await sendOpsForm(session, f.id, 'sms', { reminder: true, attemptKey: key(), provider })).toMatchObject({ ok: false, state: 'cooldown' })
  })
  it('WhatsApp hands back a chat link carrying the form link', async () => {
    const f = await newForm()
    const wa = await sendOpsForm(session, f.id, 'whatsapp', { attemptKey: key() })
    if (!wa.ok || !wa.whatsapp) throw new Error('no whatsapp')
    expect(wa.whatsapp.url).toMatch(/^https:\/\/wa\.me\/972507000001\?text=/)
    expect(decodeURIComponent(wa.whatsapp.url)).toContain(f.link)
  })
  it('the same press twice makes one form', async () => {
    const operationId = key()
    const first = await createOpsForm(session, { operationId, customerName: 'פעם אחת', phones: ['050-7000030'] })
    const again = await createOpsForm(session, { operationId, customerName: 'פעם אחת', phones: ['050-7000030'] })
    expect(again).toEqual(first)
  })
  it('another organisation cannot see, send or change it', async () => {
    const f = await newForm()
    const other = await team()
    expect(await getOpsForm(other, f.id)).toBeNull()
    expect(await sendOpsForm(other, f.id, 'sms', { provider })).toMatchObject({ ok: false, state: 'not_found' })
    expect(await setHandled(other, f.id, true)).toBe(false)
    expect((await listOpsForms(other)).rows).toEqual([])
  })
  it('the context it rides on is not a campaign anyone sees', async () => {
    await newForm()
    expect((await listGroups(session)).map((g) => g.name)).not.toContain('טפסי תפעול')
  })
})

describe('automatic reminders', () => {
  it('two, on days 2 and 4 after the first send, then silence', async () => {
    const own = await team()
    const created = await createOpsForm(own, { customerName: 'שטראוס', phones: ['050-7000010'] })
    if (!created.ok) throw new Error(created.message)
    const sentAt = new Date(Date.now() - 5 * DAY)
    await sendOpsForm(own, created.id, 'sms', { attemptKey: key(), provider })
    const lead = (await db.select({ leadId: schema.opsForms.leadId }).from(schema.opsForms).where(eq(schema.opsForms.id, created.id)))[0].leadId
    await db.update(schema.messageSends).set({ sentAt }).where(eq(schema.messageSends.leadId, lead))
    const next = async () => (await getOpsForm(own, created.id))!.nextReminderAt
    const reminders = async () => (await db.select({ k: schema.messageSends.attemptKey }).from(schema.messageSends).where(and(eq(schema.messageSends.leadId, lead), eq(schema.messageSends.event, 'ops_form_reminder')))).length

    expect(await next()).toBe(new Date(sentAt.getTime() + 2 * DAY).toISOString())
    await runOpsFormCron(new Date(sentAt.getTime() + 1 * DAY), provider)
    expect(await reminders()).toBe(0)

    await runOpsFormCron(new Date(sentAt.getTime() + 2 * DAY + 1), provider)
    expect(await reminders()).toBe(1)
    expect(delivered.at(-1)!.body).toContain('תזכורת')
    expect(await next()).toBe(new Date(sentAt.getTime() + 4 * DAY).toISOString())

    // The first reminder was "just now" for the cooldown; move it back as the real days would.
    await db.update(schema.messageSends).set({ sentAt: new Date(sentAt.getTime() + 2 * DAY) }).where(and(eq(schema.messageSends.leadId, lead), eq(schema.messageSends.event, 'ops_form_reminder')))
    await runOpsFormCron(new Date(), provider)
    expect(await reminders()).toBe(2)
    expect(await next()).toBeNull()
    await runOpsFormCron(new Date(Date.now() + 30 * DAY), provider)
    expect(await reminders()).toBe(2)
  })

  it('a reminder the provider refused is tried again the next day', async () => {
    const own = await team()
    const created = await createOpsForm(own, { customerName: 'נסיון', phones: ['050-7000012'] })
    if (!created.ok) throw new Error(created.message)
    await sendOpsForm(own, created.id, 'sms', { attemptKey: key(), provider })
    const lead = (await db.select({ leadId: schema.opsForms.leadId }).from(schema.opsForms).where(eq(schema.opsForms.id, created.id)))[0].leadId
    const sentAt = new Date(Date.now() - 2 * DAY - 60_000)
    await db.update(schema.messageSends).set({ sentAt }).where(eq(schema.messageSends.leadId, lead))
    const refusing = async () => ({ ok: false, providerMessageId: null, error: 'InforU StatusId=0 down' })
    await runOpsFormCron(new Date(sentAt.getTime() + 2 * DAY + 1000), refusing)
    const ok = async () => (await db.select({ ok: schema.messageSends.ok }).from(schema.messageSends).where(and(eq(schema.messageSends.leadId, lead), eq(schema.messageSends.event, 'ops_form_reminder')))).filter((r) => r.ok).length
    expect(await ok()).toBe(0)
    expect((await runOpsFormCron(new Date(sentAt.getTime() + 3 * DAY + 1000), provider)).reminders).toBe(1)
    expect(await ok()).toBe(1)
  })

  it('none for a form that is in, switched off, or never sent', async () => {
    const own = await team()
    const make = async (phone: string, extra = {}) => {
      const c = await createOpsForm(own, { phones: [phone], customerName: 'x', orderNumber: '1', ...extra })
      if (!c.ok) throw new Error(c.message)
      return { id: c.id, token: c.link.split('/o/')[1] }
    }
    const done = await make('050-7000020')
    const off = await make('050-7000021', { autoReminders: false })
    await make('050-7000022') // never sent
    for (const f of [done, off]) await sendOpsForm(own, f.id, 'sms', { attemptKey: key(), provider })
    await saveAnswers(done.token, complete)
    await submitOpsForm(done.token)
    const before = delivered.length
    expect((await runOpsFormCron(new Date(Date.now() + 10 * DAY), provider)).reminders).toBe(0)
    expect(delivered.length).toBe(before)
  })
})

describe('files', () => {
  const upload = async (token: string, fileName: string, sizeBytes = 1200) => {
    const pre = await presignOpsFile(token, { fileName, sizeBytes, contentType: 'image/png' })
    if (!pre.ok) return pre
    await fakeStorage.put(pre.key, Buffer.from('file-bytes'), pre.contentType)
    return adoptOpsFile(token, { key: pre.key, fileName, sizeBytes, contentType: pre.contentType })
  }

  it('upload, list by name only, staff download, remove', async () => {
    const f = await newForm()
    const up = await upload(f.token, 'logo.png')
    if (!up.ok) throw new Error('upload failed')
    const view = (await publicOpsForm(f.token))!
    expect(view.files).toEqual([{ id: up.file.id, fileName: 'logo.png', sizeBytes: 1200 }])
    expect(await stateOf(f.id)).toBe('filling')

    const file = await opsFileForDownload(session, f.id, up.file.id)
    expect(file).toMatchObject({ fileName: 'logo.png', sizeBytes: 1200 })
    expect((await getStorage().get(file!.storageKey)).toString()).toBe('file-bytes')
    expect(await opsFileForDownload(await team(), f.id, up.file.id)).toBeNull()

    expect(await removeOpsFile(f.token, up.file.id)).toEqual({ ok: true })
    expect((await publicOpsForm(f.token))!.files).toEqual([])
    expect(await opsFileForDownload(session, f.id, up.file.id)).toBeNull()
  })

  it('refuses a program, an oversized file, and a locked form', async () => {
    const f = await newForm()
    expect(await presignOpsFile(f.token, { fileName: 'run.exe', sizeBytes: 10 })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(await presignOpsFile(f.token, { fileName: 'big.pdf', sizeBytes: 26 * 1024 * 1024 })).toMatchObject({ ok: false, reason: 'invalid' })
    await setHandled(session, f.id, true)
    expect(await presignOpsFile(f.token, { fileName: 'logo.png', sizeBytes: 10 })).toMatchObject({ ok: false, reason: 'locked' })
  })

  it("one form's link cannot adopt or remove another form's file", async () => {
    const a = await newForm()
    const b = await newForm()
    const up = await upload(a.token, 'employees.xlsx')
    if (!up.ok) throw new Error('upload failed')
    const pre = await presignOpsFile(a.token, { fileName: 'x.png', sizeBytes: 5, contentType: 'image/png' })
    if (!pre.ok) throw new Error('presign failed')
    await fakeStorage.put(pre.key, Buffer.from('x'), 'image/png')
    expect(await adoptOpsFile(b.token, { key: pre.key, fileName: 'x.png', sizeBytes: 5 })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(await removeOpsFile(b.token, up.file.id)).toMatchObject({ ok: false, reason: 'not_found' })
    expect(await adoptOpsFile(a.token, { key: `${pre.key.slice(0, -4)}-missing.png`, fileName: 'x.png', sizeBytes: 5 })).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('a link that does not exist gives nothing away', async () => {
    expect(await publicOpsForm('x'.repeat(43))).toBeNull()
    expect(await saveAnswers('x'.repeat(43), { greeting: 'a' })).toEqual({ ok: false, reason: 'not_found' })
  })
})

describe('a form sent from a CRM record', () => {
  const REF = 'ABCDEF12-0000-4000-8000-00000000AB01'
  beforeAll(() => {
    process.env.FIREBERRY_SIGN_ORGANIZATION_ID = session.organizationId
  })
  afterAll(() => {
    delete process.env.FIREBERRY_SIGN_ORGANIZATION_ID
  })

  it('is linked only by the CRM\'s own organisation', async () => {
    const other = await team()
    const made = await createOpsForm(other, { customerName: 'זר', phones: ['050-7000009'], externalRef: REF })
    expect(made.ok).toBe(true)
    const [row] = await db.select({ ref: schema.opsForms.externalRef }).from(schema.opsForms).where(eq(schema.opsForms.id, made.ok ? made.id : ''))
    expect(row.ref).toBeNull()
  })

  it('is found by that record whatever the letter case, inside its own organisation only', async () => {
    const f = await newForm({ externalRef: REF.toLowerCase() })
    await newForm({ externalRef: 'drop table' })
    const mine = await listOpsForms(session, 'all', REF.toLowerCase())
    expect(mine.rows.map((r) => r.id)).toEqual([f.id])
    expect((await listOpsForms(await team(), 'all', REF)).rows).toEqual([])
  })

  it('writes its state onto the record, and a CRM that fails does not fail the form', async () => {
    const f = await newForm({ externalRef: REF })
    const written: Record<string, unknown>[] = []
    const crm = { isConfigured: () => true, updateRecord: async (_type: number, id: string, fields: Record<string, unknown>) => (written.push({ id, ...fields }), true) }
    process.env.FIREBERRY_OPS_STATUS_FIELD = 'pcfopsform'
    try {
      await pushCrmState(f.id, crm)
      await saveAnswers(f.token, { greeting: 'חג שמח' })
      await pushCrmState(f.id, crm)
      expect(written).toEqual([
        { id: REF, pcfopsform: 'טרם נשלח' },
        { id: REF, pcfopsform: 'במילוי' },
      ])
      await expect(pushCrmState(f.id, { isConfigured: () => true, updateRecord: async () => Promise.reject(new Error('down')) })).resolves.toBeUndefined()
    } finally {
      delete process.env.FIREBERRY_OPS_STATUS_FIELD
    }
  })
})

describe('the account manager', () => {
  it('is read from the quote in the CRM and shown on the list and the card', async () => {
    const own = await team()
    process.env.FIREBERRY_SIGN_ORGANIZATION_ID = own.organizationId
    try {
      const made = await createOpsForm(own, { customerName: 'עם מנהל', phones: ['050-7000013'], externalRef: 'ABCDEF12-0000-4000-8000-00000000AB09' })
      if (!made.ok) throw new Error(made.message)
      const crm = {
        isConfigured: () => true,
        getRecord: async () => ({ ownerid: '11111111-2222-3333-4444-555555555555', owneridname: 'בר' }),
        queryRecords: async () => ({ rows: [{ fullname: 'בר שמיר', username: 'BAR@xtra.co.il', emailaddress1: null }], isLastPage: true }),
      }
      expect(await rememberAccountManager(made.id, crm)).toEqual({ name: 'בר שמיר', email: 'bar@xtra.co.il' })
      expect((await listOpsForms(own)).rows.find((r) => r.id === made.id)?.accountManager).toBe('בר שמיר')
      expect((await getOpsForm(own, made.id))?.accountManager).toBe('בר שמיר')
      // A CRM that does not answer leaves the form as it was.
      expect(await rememberAccountManager(made.id, { ...crm, getRecord: async () => Promise.reject(new Error('down')) })).toBeNull()
    } finally {
      delete process.env.FIREBERRY_SIGN_ORGANIZATION_ID
    }
  })
})

describe("the team's stages on a form", () => {
  it('marks a stage after the customer is done, shows it, filters by it, keeps the history, and finishing ends it', async () => {
    const own = await team(true)
    const made = await createOpsForm(own, { customerName: 'שלבים', phones: ['050-7000014'] })
    if (!made.ok) throw new Error(made.message)
    const token = made.link.split('/o/')[1]
    await sendOpsForm(own, made.id, 'sms', { attemptKey: key(), provider })
    await saveAnswers(token, complete)
    await submitOpsForm(token)

    expect(await setStage(own, made.id, 'no-such-stage')).toMatchObject({ ok: false })
    expect(await setStage(own, made.id, 'visuals')).toEqual({ ok: true })
    const { rows, counts } = await listOpsForms(own, 'working')
    expect(rows.map((r) => r.id)).toEqual([made.id])
    expect(rows[0]).toMatchObject({ stage: 'נראות נשלחה', distribution: { date: '2027-04-01', hour: '11:00' }, eventType: 'פסח' })
    expect(counts.working).toBe(1)
    // Still open to the customer: only finishing locks it.
    expect(await saveAnswers(token, { greeting: 'תיקון' })).toEqual({ ok: true })

    const card = (await getOpsForm(own, made.id))!
    expect(card.stageId).toBe('visuals')
    expect(card.timeline.map((t) => t.text)).toContain('שלב: נראות נשלחה (מיכל)')

    expect(await setHandled(own, made.id, true)).toBe(true)
    expect((await getOpsForm(own, made.id))!).toMatchObject({ state: 'handled', stage: null })
    expect(await setStage(own, made.id, 'visuals')).toMatchObject({ ok: false })

    // The organisation's own list, saved in the settings.
    expect(await saveOpsConfig(own, { questions: DEFAULT_QUESTIONS, recipients: [], stages: [{ id: 'visuals', label: 'נראות נשלחה' }, { label: 'הלקוח אישר' }] })).toEqual({ ok: true })
    expect((await getOpsForm(own, made.id))!.stages.map((s) => s.label)).toEqual(['נראות נשלחה', 'הלקוח אישר'])
  })
})
