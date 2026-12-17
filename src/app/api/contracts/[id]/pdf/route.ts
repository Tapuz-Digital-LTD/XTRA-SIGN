import { NextResponse } from 'next/server'
import { requireStaff } from '@/server/auth/session'
import { contractPdfForStaff } from '@/server/contracts/contracts'
import { templateFailure } from '@/server/http/template-errors'

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireStaff()
    const { id } = await context.params
    const found = await contractPdfForStaff(session, id)
    if (!found) return NextResponse.json({ error: { message: 'ההסכם לא נמצא.' } }, { status: 404 })
    const download = new URL(request.url).searchParams.get('download') === '1'
    return new Response(new Uint8Array(found.pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="agreement.pdf"; filename*=UTF-8''${encodeURIComponent(found.fileName)}`,
      },
    })
  } catch (error) {
    return templateFailure(error)
  }
}
