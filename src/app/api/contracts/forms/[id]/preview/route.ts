import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { previewPdf } from '@/server/contracts/forms'
import { consume } from '@/server/http/rate-limit'
import { templateFailure } from '@/server/http/template-errors'

/** The PDF the saved draft would print, with example details. Reads only, so a plain link opens it. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireStaff()
    if (!session.isAdmin) return NextResponse.json({ error: { message: 'רק מנהל מערכת יכול לערוך הסכם.' } }, { status: 403 })
    const gate = await consume('contractAccess', `preview:${session.userId}`)
    if (!gate.allowed) return NextResponse.json({ error: { message: 'יותר מדי תצוגות מקדימות ברצף. נסו שוב בעוד כמה דקות.' } }, { status: 429 })
    const result = await previewPdf(session, (await context.params).id)
    if (!result.ok) return NextResponse.json({ error: { message: result.message } }, { status: 422 })
    return new NextResponse(new Uint8Array(result.pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="preview.pdf"', 'Cache-Control': 'no-store' } })
  } catch (error) {
    return templateFailure(error)
  }
}
