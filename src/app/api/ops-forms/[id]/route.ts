import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { getOpsForm, updateOpsForm } from '@/server/ops-forms/ops-forms'

type Context = { params: Promise<{ id: string }> }
const missing = () => NextResponse.json({ error: { message: 'הטופס לא נמצא.' } }, { status: 404 })

export async function GET(_request: Request, context: Context) {
  try {
    const session = await requireStaff()
    const form = await getOpsForm(session, (await context.params).id)
    return form ? NextResponse.json({ form }) : missing()
  } catch (error) {
    return templateFailure(error)
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const { id } = await context.params
    const result = await updateOpsForm(session, id, body)
    if (!result.ok) return NextResponse.json({ error: { message: result.message } }, { status: 400 })
    const form = await getOpsForm(session, id)
    return form ? NextResponse.json({ ok: true, form }) : missing()
  } catch (error) {
    return templateFailure(error)
  }
}
