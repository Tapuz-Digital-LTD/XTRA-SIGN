import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { OpsFormsTable } from '@/components/ops-forms/OpsFormsTable'
import type { OpsFilter } from '@/lib/ops-form'
import { getSession } from '@/server/auth/session'
import { getOpsConfig, listOpsForms } from '@/server/ops-forms/ops-forms'

export const dynamic = 'force-dynamic'

const FILTERS: OpsFilter[] = ['all', 'waiting', 'submitted', 'working', 'handled']

/** Operations forms: what customers fill in after a deal closes, and where each form stands. */
export default async function OperationsPage({ searchParams }: { searchParams: Promise<{ filter?: string | string[]; form?: string | string[] }> }) {
  const session = await getSession()
  if (!session) redirect('/login')

  const params = await searchParams
  const filter = FILTERS.find((f) => f === params.filter) ?? 'all'
  const form = typeof params.form === 'string' ? params.form : undefined
  const [{ rows, counts }, config] = await Promise.all([listOpsForms(session, filter), getOpsConfig(session.organizationId)])

  return (
    <AppShell>
      <h1 className="text-2xl font-bold tracking-tight text-fg">טפסי תפעול</h1>
      <p className="mt-1 text-sm text-muted">הפרטים שלקוחות ממלאים אחרי סגירת עסקה.</p>
      {/* Keyed by the form in the address: a second notification opens its own card. */}
      <OpsFormsTable key={form ?? ''} rows={rows} counts={counts} filter={filter} config={config} isAdmin={session.isAdmin} openId={form} />
    </AppShell>
  )
}
