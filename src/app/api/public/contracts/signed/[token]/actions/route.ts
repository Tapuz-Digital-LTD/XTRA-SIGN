import { NextResponse } from 'next/server'
import { readAction } from '@/server/contracts/actions-http'
import { contractIdForAgent, contractStatus, runContractAction } from '@/server/contracts/contracts'
import { consume } from '@/server/http/rate-limit'

/**
 * The done screen's buttons, on the device that signed. The signer's link alone
 * does not open them: the request must carry the agent key returned at signing.
 */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const read = await readAction(request)
  if ('response' in read) return read.response
  // Looking is cheap and polled; sending is counted.
  if (read.action !== 'status') {
    const gate = await consume('contractAccess', token.slice(0, 64))
    if (!gate.allowed) return NextResponse.json({ error: { message: 'יותר מדי פעולות ברצף. נסו שוב בעוד כמה דקות.' } }, { status: 429 })
  }
  const id = await contractIdForAgent(token, read.body.key)
  if (!id) return NextResponse.json({ error: { message: 'אין הרשאה לפעולה הזו.' } }, { status: 403 })
  if (read.action === 'status') return NextResponse.json({ status: await contractStatus(id) })
  const result = await runContractAction(id, read.action, read.body)
  return NextResponse.json(result.ok ? { status: result.status } : { error: { message: result.message }, status: result.status }, { status: result.ok ? 200 : 422 })
}
