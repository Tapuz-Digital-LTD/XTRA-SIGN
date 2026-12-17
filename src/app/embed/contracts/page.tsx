import { EmbedContracts } from '@/components/embed/EmbedContracts'
import { embedDemoOrigins, embedPanels } from '@/lib/embed'
import { getStaff } from '@/server/auth/session'
import { listTracking } from '@/server/contracts/invites'
import { publicBaseUrl } from '@/server/http/public-url'
import '../../c/contract.css'

export const dynamic = 'force-dynamic'

const FILTERS = ['all', 'open', 'signed'] as const

/** The supplier agreements in the CRM's menu: signed, and waiting to be signed. */
export default async function EmbedContractsPage({ searchParams }: { searchParams: Promise<{ state?: string | string[]; q?: string | string[]; connected?: string | string[] }> }) {
  const params = await searchParams
  const session = await getStaff()
  const filter = FILTERS.find((f) => f === params.state) ?? 'all'
  const q = typeof params.q === 'string' ? params.q : ''
  return <EmbedContracts frame={{ signedIn: Boolean(session), origins: embedDemoOrigins(), panels: embedPanels(), retried: params.connected === '1', publicUrl: publicBaseUrl() }} data={session ? await listTracking(session, q, filter) : null} filter={filter} q={q} />
}
