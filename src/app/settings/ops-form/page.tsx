import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { OpsFormSettings } from '@/components/ops-forms/OpsFormSettings'
import { SettingsNav } from '@/components/settings/SettingsNav'
import { getSession } from '@/server/auth/session'
import { getOpsConfig } from '@/server/ops-forms/ops-forms'

/** The default questions of the operations form, and who is mailed when a customer finishes. */
export default async function OpsFormSettingsPage() {
  const session = await getSession()
  if (!session) redirect('/login')
  if (!session.isAdmin) redirect('/agreements')

  const config = await getOpsConfig(session.organizationId)

  return (
    <AppShell>
      <h1 className="text-2xl font-bold tracking-tight text-fg">טופס תפעול</h1>
      <p className="mt-1 text-sm text-muted">שינוי כאן חל על טפסים חדשים בלבד. טופס שכבר נשלח לא משתנה.</p>
      <SettingsNav />
      <div className="mt-4 rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <OpsFormSettings config={config} />
      </div>
    </AppShell>
  )
}
