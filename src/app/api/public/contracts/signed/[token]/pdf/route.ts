import { NextResponse } from 'next/server'
import { consume } from '@/server/http/rate-limit'
import { signedPdf } from '@/server/contracts/contracts'

/** The signed copy behind the signer's personal link. */
export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const gate = await consume('contractAccess', token.slice(0, 64))
  if (!gate.allowed) return NextResponse.json({ error: { message: 'יותר מדי בקשות. נסו שוב בעוד רגע.' } }, { status: 429 })
  const found = await signedPdf(token)
  if (!found) return NextResponse.json({ error: { message: 'הקישור לא נמצא.' } }, { status: 404 })
  const download = new URL(request.url).searchParams.get('download') === '1'
  return new Response(new Uint8Array(found.pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="agreement.pdf"; filename*=UTF-8''${encodeURIComponent(found.fileName)}`,
      'Cache-Control': 'private, no-store',
    },
  })
}
