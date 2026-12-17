import type { Metadata } from 'next'
import { ContractForm } from '@/components/contracts/ContractForm'
import { publicForm } from '@/server/contracts/contracts'
import '../contract.css'

/**
 * An agreement's public link: the form an agent fills with a supplier, on a
 * tablet, phone or computer. No login — the link opens an empty form.
 */
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'XTRA · הסכם לחתימה', robots: { index: false, follow: false } }

const logoOf = (name: string) => (/^[\w-]+\.(jpe?g|png)$/i.test(name) ? `/contracts/${name}` : null)

export default async function ContractPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const form = await publicForm(slug)
  if (!form) {
    return (
      <div className="sa" dir="rtl">
        <div className="sa-wrap">
          <div className="sa-card sa-missing">
            <h1 className="sa-h">הקישור לא נמצא</h1>
            <p className="sa-sub">ייתכן שהוא הועתק חלקית. בקשו את הקישור מחדש מ-XTRA.</p>
          </div>
        </div>
      </div>
    )
  }
  return <ContractForm slug={form.slug} definition={form.definition} agents={form.agents} logo={logoOf(form.definition.company.logo)} />
}
