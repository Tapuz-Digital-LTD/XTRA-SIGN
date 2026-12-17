import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { listAgents, saveAgent } from '@/server/contracts/contracts'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'

export async function GET() {
  try {
    const session = await requireStaff()
    return NextResponse.json({ agents: await listAgents(session.organizationId) })
  } catch (error) {
    return templateFailure(error)
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const saved = await saveAgent(session, null, body)
    return saved.ok ? NextResponse.json({ id: saved.id }) : NextResponse.json({ error: { message: saved.message } }, { status: 400 })
  } catch (error) {
    return templateFailure(error)
  }
}
