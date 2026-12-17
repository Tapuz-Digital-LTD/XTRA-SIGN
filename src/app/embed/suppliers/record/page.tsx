import { EmbedSupplierAgreement } from '@/components/embed/EmbedSupplierAgreement'
import { embedDemoOrigins, embedPanels } from '@/lib/embed'
import { getStaff } from '@/server/auth/session'
import { supplierPanel } from '@/server/contracts/invites'
import { publicBaseUrl } from '@/server/http/public-url'
import { cleanRef } from '@/server/ops-forms/ops-forms'
import '../../../c/contract.css'

export const dynamic = 'force-dynamic'

/** The panel inside a CRM supplier card: send this supplier the agreement to sign, and see where it stands. */
export default async function EmbedSupplierRecordPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[]; connected?: string | string[] }> }) {
  const params = await searchParams
  const session = await getStaff()
  const ref = cleanRef(params.ref)
  return (
    <EmbedSupplierAgreement
      frame={{ signedIn: Boolean(session), origins: embedDemoOrigins(), panels: embedPanels(), retried: params.connected === '1', publicUrl: publicBaseUrl() }}
      recordRef={ref}
      panel={session && ref ? await supplierPanel(session, ref) : null}
    />
  )
}
