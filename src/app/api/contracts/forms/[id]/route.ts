import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { archiveForm, discardDraft, publishForm, saveDraft } from '@/server/contracts/forms'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'

const MAX_BODY = 400_000
const adminOnly = () => NextResponse.json({ error: { message: 'רק מנהל מערכת יכול לערוך הסכם.' } }, { status: 403 })

async function read(request: Request): Promise<Record<string, unknown> | null> {
  const raw = await request.text().catch(() => '')
  if (raw.length > MAX_BODY) return null
  try {
    const body: unknown = JSON.parse(raw)
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Save the editor's work as a draft. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    if (!session.isAdmin) return adminOnly()
    const body = await read(request)
    if (!body) return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const result = await saveDraft(session, (await context.params).id, body)
    return result.ok ? NextResponse.json({ form: result.form }) : NextResponse.json({ error: { message: result.message } }, { status: 404 })
  } catch (error) {
    return templateFailure(error)
  }
}

/** Publish the draft, throw it away, or archive the agreement. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    if (!session.isAdmin) return adminOnly()
    const { id } = await context.params
    const body = await read(request)
    if (body?.action === 'archive') return (await archiveForm(session, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: 'ההסכם לא נמצא.' } }, { status: 404 })
    if (body?.action !== 'publish' && body?.action !== 'discard') return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const result = body.action === 'publish' ? await publishForm(session, id) : await discardDraft(session, id)
    return result.ok ? NextResponse.json({ form: result.form }) : NextResponse.json({ error: { message: result.message }, problems: result.problems }, { status: 422 })
  } catch (error) {
    return templateFailure(error)
  }
}
