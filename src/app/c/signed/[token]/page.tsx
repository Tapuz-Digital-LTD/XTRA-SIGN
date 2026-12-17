import type { Metadata } from 'next'
import { Check, Download, FileText } from 'lucide-react'
import { signedView } from '@/server/contracts/contracts'
import '../../contract.css'

/** The signer's personal link to their signed agreement (sent by SMS, email and WhatsApp). */
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'XTRA · ההסכם החתום', robots: { index: false, follow: false } }

export default async function SignedContractPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const view = await signedView(token)
  if (!view) {
    return (
      <div className="sa" dir="rtl">
        <div className="sa-wrap">
          <div className="sa-card sa-missing">
            <h1 className="sa-h">הקישור לא נמצא</h1>
            <p className="sa-sub">ייתכן שהוא הועתק חלקית. נסו לפתוח אותו שוב מההודעה שקיבלתם.</p>
          </div>
        </div>
      </div>
    )
  }
  const pdf = `/api/public/contracts/signed/${token}/pdf`
  const date = new Date(view.signedAt).toLocaleDateString('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' })
  return (
    <div className="sa" dir="rtl">
      <header className="sa-top">
        <div className="sa-toptitle">
          <div className="t">{view.title}</div>
          <div className="s">{view.businessName}</div>
        </div>
      </header>
      <div className="sa-wrap">
        <div className="sa-card sa-done">
          <div className="ic">
            <Check size={40} strokeWidth={3} aria-hidden />
          </div>
          <h1 className="sa-h">ההסכם חתום</h1>
          <p className="sa-sub" style={{ margin: 0 }}>
            נחתם ב-{date}
            {view.signerName ? ` על ידי ${view.signerName}` : ''}
          </p>
        </div>
        <div className="sa-tiles">
          <a className="sa-tile" href={pdf} target="_blank" rel="noreferrer">
            <span className="ti">
              <FileText size={20} aria-hidden />
            </span>
            <span>
              <span className="tt">צפייה בהסכם</span>
              <span className="dd">נפתח כ-PDF</span>
            </span>
          </a>
          <a className="sa-tile" href={`${pdf}?download=1`}>
            <span className="ti">
              <Download size={20} aria-hidden />
            </span>
            <span>
              <span className="tt">הורדת PDF</span>
              <span className="dd">שמירה במכשיר</span>
            </span>
          </a>
        </div>
      </div>
    </div>
  )
}
