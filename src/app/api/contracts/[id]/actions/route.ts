import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { readAction } from '@/server/contracts/actions-http'
import { contractIdForStaff, contractStatus, runContractAction } from '@/server/contracts/contracts'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const { id: raw } = await context.params
    const read = await readAction(request)
    if ('response' in read) return read.response
    const id = await contractIdForStaff(session, raw)
    if (!id) return NextResponse.json({ error: { message: 'ההסכם לא נמצא.' } }, { status: 404 })
    if (read.action === 'status') return NextResponse.json({ status: await contractStatus(id) })
    const result = await runContractAction(id, read.action, read.body)
    return NextResponse.json(result.ok ? { status: result.status } : { error: { message: result.message }, status: result.status }, { status: result.ok ? 200 : 422 })
  } catch (error) {
    return templateFailure(error)
  }
}
