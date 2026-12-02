import { NextResponse } from 'next/server'
import type { OpsFilter } from '@/lib/ops-form'
import { requireStaff } from '@/server/auth/session'
import { assertSameOrigin } from '@/server/http/csrf'
import { templateFailure } from '@/server/http/template-errors'
import { contactPointsOf } from '@/server/invitations/invitations'
import { cleanRef, createOpsForm, getOpsForm, listOpsForms, sendOpsForm, type OpsSendResult } from '@/server/ops-forms/ops-forms'

const FILTERS = ['all', 'waiting', 'submitted', 'working', 'handled']
const CHANNELS = ['sms', 'email', 'whatsapp'] as const

export async function GET(request: Request) {
  try {
    const session = await requireStaff()
    const params = new URL(request.url).searchParams
    const filter = params.get('filter') ?? 'all'
    // `ref` narrows the list to the forms of one CRM record (the panel inside a quote).
    return NextResponse.json(await listOpsForms(session, (FILTERS.includes(filter) ? filter : 'all') as OpsFilter, params.has('ref') ? (cleanRef(params.get('ref')) ?? 'none') : null))
  } catch (error) {
    return templateFailure(error)
  }
}

/** Creates the form and, in the same press, sends it on every channel that was ticked. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    const session = await requireStaff()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: { message: 'הבקשה אינה תקינה.' } }, { status: 400 })
    const operationId = typeof body.operationId === 'string' && /^[A-Za-z0-9:_-]{8,120}$/.test(body.operationId) ? body.operationId : null
    if (!operationId) return NextResponse.json({ error: { message: 'חסר מזהה פעולה.' } }, { status: 400 })
    const created = await createOpsForm(session, body)
    if (!created.ok) return NextResponse.json({ error: { message: created.message } }, { status: 400 })

    const channels = Array.isArray(body.channels) ? body.channels : []
    const card = await getOpsForm(session, created.id)
    const points = contactPointsOf({ phone: card?.phones[0] ?? null, email: card?.emails[0] ?? null, data: { phones: card?.phones, emails: card?.emails } })
    const sends: ({ channel: string; to: string } & OpsSendResult)[] = []
    // One at a time, WhatsApp last: each address answers for itself.
    for (const channel of CHANNELS) {
      if (!channels.includes(channel)) continue
      for (const [index, to] of (channel === 'email' ? points.emails : points.phones).entries()) {
        sends.push({ channel, to, ...(await sendOpsForm(session, created.id, channel, { to, attemptKey: `${operationId}:${channel}:${index}` })) })
      }
    }
    return NextResponse.json({ ok: true, id: created.id, link: created.link, sends })
  } catch (error) {
    return templateFailure(error)
  }
}
