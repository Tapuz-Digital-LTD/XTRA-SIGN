import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { AgentsManager } from '@/components/contracts/AgentsManager'
import { AgreementsTable } from '@/components/contracts/AgreementsTable'
import { FormsList } from '@/components/contracts/FormsList'
import { OfficeSettings } from '@/components/contracts/OfficeSettings'
import { getSession } from '@/server/auth/session'
import { listAgents, listForms } from '@/server/contracts/contracts'
import { listTracking } from '@/server/contracts/invites'
import { officeEmail } from '@/server/contracts/notify'
import '../c/contract.css'

export const dynamic = 'force-dynamic'

const TABS = [
  { key: 'signed', label: 'כל ההסכמים' },
  { key: 'links', label: 'סוגי הסכמים וקישורים' },
  { key: 'agents', label: 'סוכנים' },
  { key: 'settings', label: 'הגדרות' },
] as const

const STATES = ['all', 'open', 'signed'] as const

/** Digital agreements: what was signed and what is still waiting, the links agents sign with, and the agents themselves. */
export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; state?: string }> }) {
  const session = await getSession()
  if (!session) redirect('/login')
  const params = await searchParams
  const tab = TABS.find((t) => t.key === params.tab)?.key ?? 'signed'
  const q = typeof params.q === 'string' ? params.q : ''

  return (
    <AppShell>
      <h1 className="text-2xl font-bold tracking-tight text-fg">הסכמים</h1>
      <p className="mt-1 text-sm text-muted">הסכמים דיגיטליים: ממלאים, חותמים, וה-PDF נשמר כאן.</p>
      <nav className="mt-4 flex gap-1 border-b border-line" aria-label="לשוניות">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === 'signed' ? '/contracts' : `/contracts?tab=${t.key}`}
            aria-current={tab === t.key ? 'page' : undefined}
            className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm transition ${tab === t.key ? 'border-brand font-semibold text-fg' : 'border-transparent text-muted hover:text-fg'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="mt-6">
        {tab === 'signed' ? (
          <Signed session={session} q={q} state={STATES.find((x) => x === params.state) ?? 'all'} />
        ) : tab === 'links' ? (
          <Links session={session} />
        ) : tab === 'agents' ? (
          <AgentsManager initial={await listAgents(session.organizationId)} />
        ) : (
          <OfficeSettings initial={await officeEmail(session.organizationId)} />
        )}
      </div>
    </AppShell>
  )
}

async function Signed({ session, q, state }: { session: NonNullable<Awaited<ReturnType<typeof getSession>>>; q: string; state: (typeof STATES)[number] }) {
  return (
    <AgreementsTable
      data={await listTracking(session, q, state)}
      filter={state}
      q={q}
      basePath="/contracts"
      empty={
        <>
          <p className="font-semibold text-fg">עדיין אין הסכמים</p>
          <p className="mt-1 text-sm text-muted">
            שולחים לסוכנים את הקישור מהלשונית{' '}
            <Link href="/contracts?tab=links" className="text-brand underline-offset-4 hover:underline">
              סוגי הסכמים וקישורים
            </Link>
            , או שולחים הסכם מתוך כרטיס ספק ב-Fireberry. כל הסכם מופיע כאן.
          </p>
        </>
      }
    />
  )
}

async function Links({ session }: { session: NonNullable<Awaited<ReturnType<typeof getSession>>> }) {
  return <FormsList forms={await listForms(session)} canEdit={session.isAdmin} />
}
