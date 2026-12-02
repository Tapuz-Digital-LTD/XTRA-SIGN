/** Internal event names never reach the screen. Anything unmapped is skipped. */
const LABELS: Record<string, string> = {
  created: 'נוצר',
  document_generated: 'המסמך הוכן',
  document_generation_failed: 'הכנת המסמך נכשלה',
  sent: 'ההסכם נשלח לחתימה',
  email_sent: 'נשלח באימייל',
  sms_sent: 'נשלח ב-SMS',
  whatsapp_share_opened: 'שותף ב-WhatsApp',
  viewed: 'הספק פתח את ההסכם',
  otp_sent: 'נשלח קוד אימות',
  otp_verified: 'הספק הזין את קוד האימות',
  archived: 'הועבר לארכיון',
  restored: 'הוחזר מהארכיון',
  removed: 'הוסר במחיקה מוגנת',
  field_completed: 'מולא שדה',
  signature_applied: 'הספק חתם',
  completed: 'החתימה הושלמה',
  declined: 'נדחה',
  canceled: 'בוטל',
  expired: 'פג תוקף',
  reminder_sent: 'נשלחה תזכורת',
  link_renewed: 'קישור החתימה חודש',
  new_version_created: 'נוצרה גרסה חדשה',
  saved_as_template: 'נשמר כתבנית',
  crm_uploaded: 'הועלה ל-CRM',
  company_linked: 'שויך לספק/לקוח',
}

const formatter = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function Timeline({ events }: { events: { type: string; createdAt: Date }[] }) {
  const visible = events.filter((event) => LABELS[event.type])

  if (visible.length === 0) {
    return <p className="mt-2 text-sm text-muted">אין עדיין אירועים.</p>
  }

  return (
    <ol className="mt-3 flex flex-col gap-2.5">
      {visible.map((event, index) => (
        <li key={index} className="flex items-baseline gap-2 text-sm">
          <span aria-hidden="true" className="text-[var(--status-success)]">
            ✓
          </span>
          <span className="text-fg">{LABELS[event.type]}</span>
          <time dateTime={event.createdAt.toISOString()} className="ms-auto text-xs text-muted">
            {formatter.format(event.createdAt)}
          </time>
        </li>
      ))}
    </ol>
  )
}
