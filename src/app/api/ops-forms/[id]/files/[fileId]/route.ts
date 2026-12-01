import { NextResponse } from 'next/server'
import { attachmentFilename } from '@/lib/content-disposition'
import { requireStaff, UnauthorizedError } from '@/server/auth/session'
import { opsFileForDownload } from '@/server/ops-forms/ops-forms'

/**
 * Staff only. Always an attachment, never rendered: the file came from a
 * stranger, so the browser is told to save it and not to guess its type.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string; fileId: string }> }) {
  try {
    const session = await requireStaff()
    const { id, fileId } = await context.params
    const file = await opsFileForDownload(session, id, fileId)
    if (!file) return NextResponse.json({ error: { message: 'הקובץ אינו זמין.' } }, { status: 404 })
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': attachmentFilename(file.fileName),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: { message: 'נדרשת התחברות.' } }, { status: 401 })
    return NextResponse.json({ error: { message: 'הקובץ אינו זמין.' } }, { status: 404 })
  }
}
