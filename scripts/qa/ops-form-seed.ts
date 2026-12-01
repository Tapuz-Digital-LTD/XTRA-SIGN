/**
 * Local demo data for the operations form: one form per state, printed with
 * its customer link. Run against a development database only.
 *
 *   DATABASE_URL=… SIGN_PUBLIC_URL=http://localhost:3100 npx dotenv-cli -e .env.local -- npx tsx scripts/qa/ops-form-seed.ts
 */
import { getDb, schema } from '../../src/server/db'
import { createOpsForm, markOpened, saveAnswers, setHandled, submitOpsForm } from '../../src/server/ops-forms/ops-forms'

async function main() {
  if (process.env.NODE_ENV === 'production' || !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? '')) throw new Error('development database only')
  const [user] = await getDb().select().from(schema.users).limit(1)
  if (!user) throw new Error('no user — run scripts/bootstrap-admin.ts first')
  const session = { userId: user.id, organizationId: user.organizationId, email: user.email, name: user.name, isAdmin: user.isAdmin }
  const full = { event_type: { value: 'ראש השנה' }, distribution_date: '2027-09-14', greeting: 'עובדים יקרים,\nשנה טובה ומתוקה! תודה על שנה של עשייה משותפת.\nהנהלת אלקטרה', banners: { needed: 'yes', maker: 'xtra' }, notes: 'חשוב שההפצה תצא לפני 10:00 בבוקר.' }
  const make = async (input: Record<string, unknown>) => {
    const created = await createOpsForm(session, input)
    if (!created.ok) throw new Error(created.message)
    return { ...created, token: created.link.split('/o/')[1] }
  }
  const fresh = await make({ customerName: 'טבע תעשיות', orderNumber: '48240', contactName: 'שירה גולן', phones: ['052-5550001'], emails: ['shira@teva.test'] })
  const blank = await make({ contactName: 'תמר שלום', phones: ['052-5550002'] })
  const opened = await make({ customerName: 'עיריית חולון', orderNumber: '48227', contactName: 'אבי מזרחי', phones: ['052-5550003'] })
  await markOpened(opened.token)
  const filling = await make({ customerName: 'שטראוס מים', orderNumber: '48231', contactName: 'נועה ברק', phones: ['052-5550004'], emails: ['noa@strauss.test'] })
  await markOpened(filling.token)
  await saveAnswers(filling.token, { event_type: { value: 'פסח' }, greeting: 'חג שמח!' })
  const done = await make({ customerName: 'אלקטרה מוצרי צריכה', orderNumber: '48213', contactName: 'דנה לוי', phones: ['052-5550005'], emails: ['dana@electra.test'] })
  await markOpened(done.token)
  await saveAnswers(done.token, full)
  await submitOpsForm(done.token)
  const handled = await make({ customerName: 'אל על', orderNumber: '48102', contactName: 'גיל פרץ', phones: ['052-5550006'] })
  await saveAnswers(handled.token, full)
  await submitOpsForm(handled.token)
  await setHandled(session, handled.id, true)
  for (const [name, f] of Object.entries({ fresh, blank, opened, filling, done, handled })) console.log(name.padEnd(8), f.link)
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
