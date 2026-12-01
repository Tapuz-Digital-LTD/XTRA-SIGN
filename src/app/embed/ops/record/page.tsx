import { EmbedOps } from '@/components/embed/EmbedOps'
import { embedDemoOrigins, embedPanels } from '@/lib/embed'
import { getStaff } from '@/server/auth/session'
import { publicBaseUrl } from '@/server/http/public-url'
import { cleanRef, getOpsConfig, listOpsForms } from '@/server/ops-forms/ops-forms'

export const dynamic = 'force-dynamic'

/** The panel inside one CRM quote: that order's operations forms. The panel tells the page which quote; until then there is nothing to list. */
export default async function EmbedOpsRecordPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[]; connected?: string | string[] }> }) {
  const params = await searchParams
  const session = await getStaff()
  const ref = cleanRef(params.ref)
  const data = session && ref ? { ...(await listOpsForms(session, 'all', ref)), config: await getOpsConfig(session.organizationId) } : null
  return <EmbedOps frame={{ signedIn: Boolean(session), origins: embedDemoOrigins(), panels: embedPanels(), retried: params.connected === '1', publicUrl: publicBaseUrl() }} data={data} filter="all" recordRef={ref} />
}
