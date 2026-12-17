import { notFound, redirect } from 'next/navigation'
import { AppShell } from '@/components/AppShell'
import { FormEditor } from '@/components/contracts/editor/FormEditor'
import { getSession } from '@/server/auth/session'
import { formForEdit } from '@/server/contracts/forms'

export const dynamic = 'force-dynamic'

/** The agreement editor: the form's steps and fields, the signing step and the printed text. Administrators only. */
export default async function EditFormPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session) redirect('/login')
  if (!session.isAdmin) redirect('/contracts?tab=links')
  const form = await formForEdit(session, (await params).id)
  if (!form) notFound()
  return (
    <AppShell>
      <FormEditor initial={form} />
    </AppShell>
  )
}
