import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { archiveAgent, saveAgent } from '@/server/contracts/contracts'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { id } = await context.params
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const saved = await saveAgent(session, id, body)
    return saved.ok ? NextResponse.json({ id: saved.id }) : NextResponse.json({ error: { message: saved.message } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { id } = await context.params
    return (await archiveAgent(session, id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: { message: 'הסוכן לא נמצא.' } }, { status: 404 })
  } catch (error) {
    return templateFailure(error)
  }
}
