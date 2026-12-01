import { NextResponse } from 'next/server'
import { adoptOpsFile, presignOpsFile } from '@/server/ops-forms/ops-forms'
import { publicBody, publicRefusal } from '@/server/ops-forms/public-http'

/** Two steps, like every upload here: ask where to send the file, then say it arrived. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const read = await publicBody(request, token, 'opsFormFile')
  if ('response' in read) return read.response
  const result = read.body.step === 'adopt' ? await adoptOpsFile(token, read.body) : await presignOpsFile(token, read.body)
  if (result.ok) return NextResponse.json(result)
  if (result.reason === 'invalid') return NextResponse.json({ error: { message: result.message } }, { status: 400 })
  return publicRefusal(result.reason)
}
