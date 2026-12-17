import { NextResponse } from 'next/server'
import type { ContractAction } from './contracts'

/** The after-signing actions, as both the signing device and the staff screen speak them. */
export const ACTIONS: ContractAction[] = ['status', 'resend', 'office', 'crm']

export async function readAction(request: Request): Promise<{ action: ContractAction; body: Record<string, unknown> } | { response: NextResponse }> {
  const raw = await request.text().catch(() => '')
  if (raw.length > 4000) return { response: NextResponse.json({ error: { message: 'הבקשה גדולה מדי.' } }, { status: 413 }) }
  let body: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
  } catch {}
  const action = ACTIONS.find((a) => a === body.action)
  if (!action) return { response: NextResponse.json({ error: { message: 'פעולה לא מוכרת.' } }, { status: 400 }) }
  return { action, body }
}
