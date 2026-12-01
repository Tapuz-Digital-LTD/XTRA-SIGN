import { NextResponse } from 'next/server'
import { saveAnswers } from '@/server/ops-forms/ops-forms'
import { publicBody, publicRefusal } from '@/server/ops-forms/public-http'

/** Autosave: the answers that changed, merged per question. */
export async function PATCH(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const read = await publicBody(request, token)
  if ('response' in read) return read.response
  const answers = read.body.answers
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
  const result = await saveAnswers(token, answers as Record<string, unknown>)
  return result.ok ? NextResponse.json({ ok: true }) : publicRefusal(result.reason)
}
