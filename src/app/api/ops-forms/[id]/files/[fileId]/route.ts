import { NextResponse } from 'next/server'
import { attachmentFilename } from '@/lib/content-disposition'
import { requireStaff, UnauthorizedError } from '@/server/auth/session'
import { opsFileForDownload, PROXY_MAX_BYTES } from '@/server/ops-forms/ops-forms'
import { getStorage } from '@/server/storage/blob'

/**
 * Staff only, and always a download, never rendered: the file came from a
 * stranger.
 *
 * By default a short-lived signed link to storage, so a 25MB file is not
 * squeezed through a function response (the platform caps those at 4.5MB).
 * `?proxy=1` returns the bytes themselves, for the card's download buttons
 * and the in-browser ZIP; it is refused above the cap. `?link=1` returns the
 * signed link as JSON.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string; fileId: string }> }) {
  try {
    const session = await requireStaff()
    const { id, fileId } = await context.params
    const file = await opsFileForDownload(session, id, fileId)
    if (!file) return NextResponse.json({ error: { message: 'הקובץ אינו זמין.' } }, { status: 404 })

    const params = new URL(request.url).searchParams
    if (params.get('proxy') !== '1') {
      const url = await getStorage().signedDownloadUrl(file.storageKey, { expiresInSeconds: 120, downloadFilename: file.fileName })
      // `?link=1`: the link itself, for script that then opens it (inside the CRM a redirect would be followed without the panel's session).
      return params.get('link') === '1' ? NextResponse.json({ url }) : NextResponse.redirect(url, 302)
    }
    if (file.sizeBytes > PROXY_MAX_BYTES) return NextResponse.json({ error: { message: 'הקובץ גדול מדי להורדה כאן. הורידו אותו בנפרד.' } }, { status: 413 })
    const bytes = await getStorage().get(file.storageKey)
    return new NextResponse(new Uint8Array(bytes), {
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
