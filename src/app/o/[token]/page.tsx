import type { Metadata } from 'next'
import { CustomerForm } from '@/components/ops-forms/CustomerForm'
import { publicOpsForm } from '@/server/ops-forms/ops-forms'
import './xtra.css'

/**
 * The customer's operations form: the page behind the personal link the
 * operations team sends after a deal closes. No login and no code — the link
 * is the credential. Branded XTRA (the customer's supplier), not XTRA Sign.
 */
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'XTRA · פרטים להזמנה', robots: { index: false, follow: false } }

export default async function OpsFormPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string | string[] }> }) {
  const { token } = await params
  const preview = (await searchParams).preview === '1'
  const form = await publicOpsForm(token)

  // One page for a mistyped link and for a link that never existed: nothing is given away.
  if (!form) {
    return (
      <main className="xo">
        <div className="xo-top">
          {/* eslint-disable-next-line @next/next/no-img-element -- a 30px logo; the image optimizer adds nothing here */}
          <img src="/xtra-logo.png" alt="XTRA" width={124} height={30} />
        </div>
        <div className="xo-done">
          <h1>הקישור לא נמצא</h1>
          <p>ייתכן שהוא הועתק חלקית. נסו לפתוח אותו שוב מההודעה שקיבלתם, או בקשו מאיש הקשר שלכם ב־XTRA לשלוח אותו מחדש.</p>
        </div>
      </main>
    )
  }

  return <CustomerForm token={token} initial={form} preview={preview} />
}
