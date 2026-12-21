import type { Metadata } from 'next'
import { InviteForm } from '@/components/contracts/InviteForm'
import { publicInvite } from '@/server/contracts/invites'
import '../../contract.css'

/**
 * A private link: the supplier reads what was agreed and the whole agreement,
 * checks and completes their own details, and signs, on one page.
 */
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'XTRA · הסכם לחתימה', robots: { index: false, follow: false }, referrer: 'no-referrer' }

const logoOf = (name: string) => (/^[\w-]+\.(jpe?g|png)$/i.test(name) ? `/contracts/${name}` : null)

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="sa" dir="rtl">
      <div className="sa-wrap">
        <div className="sa-card sa-missing">
          <h1 className="sa-h">{title}</h1>
          <p className="sa-sub">{children}</p>
        </div>
      </div>
    </div>
  )
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const invite = await publicInvite(token)
  if (!invite) return <Notice title="הקישור לא נמצא">ייתכן שהוא הועתק חלקית. בקשו את הקישור מחדש מ-XTRA.</Notice>
  if (invite.state === 'cancelled') return <Notice title="הקישור הזה כבר לא פעיל">נשלח אליכם קישור חדש יותר, או שההסכם בוטל. לכל שאלה פנו לאיש הקשר שלכם ב-XTRA.</Notice>
  if (invite.state === 'signed') {
    return (
      <Notice title="ההסכם כבר נחתם">
        תודה! העותק החתום נשלח אליכם במייל וב-SMS.{' '}
        <a className="sa-link" href={invite.signedLink}>
          לצפייה בהסכם החתום
        </a>
      </Notice>
    )
  }
  return <InviteForm token={token} definition={invite.definition} values={invite.values} items={invite.items} editableSteps={invite.editableSteps} sentBy={invite.sentBy} logo={logoOf(invite.definition.company.logo)} />
}
