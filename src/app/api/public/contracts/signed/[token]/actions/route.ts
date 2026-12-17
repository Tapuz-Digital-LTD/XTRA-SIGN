import { NextResponse } from 'next/server'
import { readAction } from '@/server/contracts/actions-http'
import { contractIdForAgent, contractStatus, runContractAction } from '@/server/contracts/contracts'
import { consume } from '@/server/http/rate-limit'
import { clientIp } from '@/server/log'

/**
 * The done screen's buttons, on the device that signed. The signer's link alone
 * does not open them: the request must carry the agent key returned at
 * signing, which works for a day. No login stands behind that key, so what it
 * may send is narrow (see `runContractAction`) and counted per link and per IP.
 */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const read = await readAction(request)
  if ('response' in read) return read.response
  // Looking is cheap and polled; sending is counted.
  if (read.action !== 'status') {
    // An address we cannot read shares one bucket with every other such request: the limit is never skipped.
    const gates = [await consume('contractAccess', token.slice(0, 64)), await consume('contractDevice', `ip:${clientIp(request) ?? 'unknown'}`)]
    if (gates.some((g) => !g.allowed)) return NextResponse.json({ error: { message: 'יותר מדי פעולות ברצף. נסו שוב בעוד כמה דקות.' } }, { status: 429 })
  }
  const id = await contractIdForAgent(token, read.body.key)
  if (!id) return NextResponse.json({ error: { message: 'אין הרשאה לפעולה הזו.' } }, { status: 403 })
  if (read.action === 'status') return NextResponse.json({ status: await contractStatus(id) })
  const result = await runContractAction(id, read.action, read.body, 'device')
  return NextResponse.json(result.ok ? { status: result.status } : { error: { message: result.message }, status: result.status }, { status: result.ok ? 200 : 422 })
}
