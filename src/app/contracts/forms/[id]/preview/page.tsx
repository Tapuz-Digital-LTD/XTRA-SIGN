import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { ContractForm } from '@/components/contracts/ContractForm'
import { getSession } from '@/server/auth/session'
import { listAgents } from '@/server/contracts/contracts'
import { formForEdit } from '@/server/contracts/forms'
import '../../../../c/contract.css'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'XTRA · תצוגה מקדימה', robots: { index: false, follow: false } }

const logoOf = (name: string) => (/^[\w-]+\.(jpe?g|png)$/i.test(name) ? `/contracts/${name}` : null)

/** The form as a signer would get it, from what is saved in the editor. Nothing typed here is kept or signed. */
export default async function PreviewFormPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session) redirect('/login')
  if (!session.isAdmin) redirect('/contracts?tab=links')
  const form = await formForEdit(session, (await params).id)
  if (!form) notFound()
  const agents = form.definition.askAgent ? (await listAgents(session.organizationId)).map((a) => ({ id: a.id, name: a.name })) : []
  return <ContractForm slug={`preview-${form.id}`} definition={form.definition} agents={agents} logo={logoOf(form.definition.company.logo)} preview />
}
