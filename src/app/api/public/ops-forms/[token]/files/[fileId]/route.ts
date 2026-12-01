import { NextResponse } from 'next/server'
import { removeOpsFile } from '@/server/ops-forms/ops-forms'
import { publicBody, publicRefusal } from '@/server/ops-forms/public-http'

export async function DELETE(request: Request, context: { params: Promise<{ token: string; fileId: string }> }) {
  const { token, fileId } = await context.params
  const read = await publicBody(request, token)
  if ('response' in read) return read.response
  const result = await removeOpsFile(token, fileId)
  return result.ok ? NextResponse.json({ ok: true }) : publicRefusal(result.reason)
}
