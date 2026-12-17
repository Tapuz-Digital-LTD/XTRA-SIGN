'use client'

import { useState } from 'react'
import { api, errorBox, errorText, formatWhen, primary, secondary, textLink } from '@/components/ops-forms/shared'
import type { InviteSummary } from '@/server/contracts/invites'

// Kept in step with the morning job in server/contracts/invites.ts.
const REMIND_EVERY_DAYS = 3
const MAX_REMINDERS = 3
export const INVITE_STATE_WORD: Record<InviteSummary['state'], string> = { open: 'נשלח, ממתין לחתימה', signed: 'נחתם', cancelled: 'בוטל' }

/** Where one private link stands, and what can be done about it: remind, copy, cancel; or the signed PDF. */
export function InviteStatus({ invite, onChange }: { invite: InviteSummary; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const act = async (action: 'remind' | 'cancel', done: string) => {
    setBusy(action)
    setNote(null)
    const r = await api(`/api/contracts/invites/${invite.id}`, 'POST', { action })
    setBusy(null)
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: errorText(r, 'הפעולה נכשלה. נסו שוב.') })
    if (r.ok) onChange()
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite.link)
      setNote({ ok: true, text: 'הקישור הועתק.' })
    } catch {
      setNote({ ok: false, text: invite.link })
    }
  }
  const failed = invite.messages.length > 0 && invite.messages.every((m) => !m.ok)
  const tone = invite.state === 'signed' ? 'border-green-200 bg-green-50' : invite.state === 'open' ? 'border-line bg-surface' : 'border-line bg-bg'

  return (
    <section className={`rounded-[var(--radius-card)] border p-4 ${tone}`}>
      <p className="text-base font-semibold">{INVITE_STATE_WORD[invite.state]}</p>
      <p className="mt-1 text-sm text-muted">
        נשלח <span suppressHydrationWarning>{formatWhen(invite.sentAt)}</span>
        {invite.sentBy ? ` על ידי ${invite.sentBy}` : ''}
        {invite.reminderCount ? ` · ${invite.reminderCount === 1 ? 'תזכורת אחת' : `${invite.reminderCount} תזכורות`}` : ''}
      </p>

      {invite.state === 'signed' && invite.contract ? (
        <>
          <p className="mt-1 text-sm">
            נחתם <span suppressHydrationWarning>{formatWhen(invite.contract.signedAt)}</span>
            {' · '}
            {invite.contract.crm === 'saved' ? 'נשמר ב-Fireberry: הכרטיס עודכן ונוצרה הצעת מחיר חתומה.' : invite.contract.crm === 'failed' ? 'עדיין לא נשמר ב-Fireberry.' : 'נשמר ב-Fireberry בעוד רגע…'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a className={primary} href={`/api/contracts/${invite.contract.id}/pdf`} target="_blank" rel="noreferrer">
              ההסכם החתום (PDF)
            </a>
            {invite.contract.crm === 'failed' ? <RetryCrm contractId={invite.contract.id} onDone={onChange} /> : null}
          </div>
        </>
      ) : null}

      {invite.state === 'open' ? (
        <>
          <p className="mt-1 text-xs text-muted">{invite.reminderCount >= MAX_REMINDERS ? 'כל התזכורות האוטומטיות נשלחו. אפשר עדיין לשלוח תזכורת ידנית.' : `תזכורת אוטומטית נשלחת לספק כל ${REMIND_EVERY_DAYS} ימים (עד ${MAX_REMINDERS} תזכורות), בבקרים של ימים א׳–ה׳.`}</p>
          {failed ? <p className={`mt-2 ${errorBox}`}>ההודעה לספק לא יצאה. אפשר לשלוח תזכורת, או להעתיק את הקישור ולשלוח אותו בעצמכם.</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy !== null} onClick={() => void act('remind', 'התזכורת נשלחה.')}>
              {busy === 'remind' ? 'שולחים…' : 'שליחת תזכורת'}
            </button>
            <button type="button" className={secondary} onClick={() => void copy()}>
              העתקת הקישור
            </button>
            <button type="button" className={textLink} disabled={busy !== null} onClick={() => void act('cancel', 'הקישור בוטל.')}>
              ביטול הקישור
            </button>
          </div>
        </>
      ) : null}
      {note ? (
        <p role="status" className={`mt-2 text-sm ${note.ok ? 'text-green-700' : 'text-red-700'}`} dir="auto">
          {note.text}
        </p>
      ) : null}
    </section>
  )
}

function RetryCrm({ contractId, onDone }: { contractId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <button
        type="button"
        className={secondary}
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(null)
          const r = await api(`/api/contracts/${contractId}/actions`, 'POST', { action: 'crm' })
          setBusy(false)
          if (r.ok) onDone()
          else setError(errorText(r, 'השמירה לא הצליחה. נסו שוב.'))
        }}
      >
        {busy ? 'שומרים…' : 'שמירה ב-Fireberry שוב'}
      </button>
      {error ? <span className="self-center text-sm text-red-700">{error}</span> : null}
    </>
  )
}
