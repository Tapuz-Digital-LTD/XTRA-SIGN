import { NextResponse } from 'next/server'
import { markOpened } from '@/server/ops-forms/ops-forms'
import { publicBody } from '@/server/ops-forms/public-http'

/** The page calls this once it is on a person's screen; a link scanner fetches the page and never gets here. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const read = await publicBody(request, token)
  if ('response' in read) return read.response
  await markOpened(token)
  return NextResponse.json({ ok: true })
}
