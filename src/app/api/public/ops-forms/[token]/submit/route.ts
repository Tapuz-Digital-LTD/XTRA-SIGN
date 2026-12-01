import { NextResponse } from 'next/server'
import { submitOpsForm } from '@/server/ops-forms/ops-forms'
import { publicBody, publicRefusal } from '@/server/ops-forms/public-http'

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const read = await publicBody(request, token)
  if ('response' in read) return read.response
  const result = await submitOpsForm(token)
  if (result.ok) return NextResponse.json({ ok: true })
  if (result.reason === 'missing') return NextResponse.json({ error: { message: 'נשארו פרטים למלא.' }, missing: result.missing }, { status: 422 })
  return publicRefusal(result.reason)
}
