import { EmbedOps } from '@/components/embed/EmbedOps'
import { embedDemoOrigins, embedPanels } from '@/lib/embed'
import type { OpsFilter } from '@/lib/ops-form'
import { getStaff } from '@/server/auth/session'
import { publicBaseUrl } from '@/server/http/public-url'
import { getOpsConfig, listOpsForms } from '@/server/ops-forms/ops-forms'
import { listOpsViews } from '@/server/ops-forms/views'

export const dynamic = 'force-dynamic'

const FILTERS: OpsFilter[] = ['all', 'waiting', 'submitted', 'working', 'handled']

/** The operations area in the CRM's menu: every form, as on the dashboard. */
export default async function EmbedOpsPage({ searchParams }: { searchParams: Promise<{ filter?: string | string[]; form?: string | string[]; view?: string | string[]; connected?: string | string[] }> }) {
  const params = await searchParams
  const session = await getStaff()
  const filter = FILTERS.find((f) => f === params.filter) ?? 'all'
  const views = session ? await listOpsViews(session) : []
  const viewId = typeof params.view === 'string' && views.some((v) => v.id === params.view) ? params.view : undefined
  const data = session ? { ...(await listOpsForms(session, viewId ? 'all' : filter)), config: await getOpsConfig(session.organizationId), views, viewId } : null
  return <EmbedOps frame={{ signedIn: Boolean(session), origins: embedDemoOrigins(), panels: embedPanels(), retried: params.connected === '1', publicUrl: publicBaseUrl() }} data={data} filter={filter} openId={typeof params.form === 'string' ? params.form : undefined} />
}
