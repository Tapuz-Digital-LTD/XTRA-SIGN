import { EmbedSupplier } from '@/components/embed/EmbedSupplier'
import { embedDemoOrigins, embedPanels } from '@/lib/embed'
import { getStaff } from '@/server/auth/session'
import { listDocuments } from '@/server/documents/queries'
import { supplierByRecord } from '@/server/embed/supplier'
import { publicBaseUrl } from '@/server/http/public-url'
import { cleanRef } from '@/server/ops-forms/ops-forms'
import { listTemplates } from '@/server/templates/templates'

export const dynamic = 'force-dynamic'

/** The panel inside a CRM supplier card: send this supplier an agreement to sign, and see the ones already sent. */
export default async function EmbedSupplierRecordPage({ searchParams }: { searchParams: Promise<{ ref?: string | string[]; connected?: string | string[] }> }) {
  const params = await searchParams
  const session = await getStaff()
  const ref = cleanRef(params.ref)
  const supplier = session && ref ? await supplierByRecord(session, ref) : null
  const [documents, templates] =
    session && supplier
      ? await Promise.all([
          listDocuments(session, { companyId: supplier.id, pageSize: 20 }),
          // Only what can actually be signed: a rendered document with a place to sign.
          listTemplates(session).then((all) => all.filter((t) => t.signatureCount > 0 && t.pageCount !== null).map((t) => ({ id: t.id, name: t.name }))),
        ])
      : [null, []]
  return (
    <EmbedSupplier
      frame={{ signedIn: Boolean(session), origins: embedDemoOrigins(), panels: embedPanels(), retried: params.connected === '1', publicUrl: publicBaseUrl() }}
      recordRef={ref}
      supplier={supplier}
      templates={templates}
      documents={(documents?.items ?? []).map((d) => ({ id: d.id, title: d.title, status: d.status, at: d.lastActivityAt.toISOString(), hasPhone: Boolean(d.recipientPhone), hasEmail: Boolean(d.recipientEmail) }))}
    />
  )
}
