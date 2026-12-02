'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CopyButton } from '@/components/ui/CopyButton'
import { Drawer } from '@/components/ui/Drawer'
import { toIsraeliNationalFormat } from '@/lib/phone'
import { zipStore } from '@/lib/zip'
import type { OpsFormCard, OpsSendResult } from '@/server/ops-forms/ops-forms'
import { CHANNEL_WORD, StateChip, Switch, api, errorBox, errorText, formatWhen, primary, relative, secondary, textLink, type Channel } from './shared'

/** The largest file the in-browser ZIP fetches; mirrors PROXY_MAX_BYTES on the server. */
const ZIP_MAX_BYTES = 4 * 1024 * 1024

/**
 * One form's whole story: what the customer answered, the files, who can be
 * reminded and how, what happened so far, and the note only staff see.
 * Opened by id, so the bell and the email can land here on any filter.
 */
type SendNote = { tone: 'ok' | 'error'; text: string } | { tone: 'whatsapp'; sendId: string; url: string }
const heading = 'text-sm font-semibold text-fg'

export function OpsFormDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter()
  const [card, setCard] = useState<OpsFormCard | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sendNotes, setSendNotes] = useState<Record<string, SendNote>>({})
  const [note, setNote] = useState('')
  const [noteSaved, setNoteSaved] = useState(false)
  const [zip, setZip] = useState<{ done: number; total: number } | null>(null)
  const [zipError, setZipError] = useState<string | null>(null)
  const [zipNote, setZipNote] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const noteLoaded = useRef(false)

  const load = useCallback(
    () =>
      api<{ form?: OpsFormCard }>(`/api/ops-forms/${id}`).then((result) => {
        const form = result.data?.form ?? null
        if (!result.ok || !form) {
          setCard(null)
          setLoadError(errorText(result, 'לא הצלחנו לטעון את הטופס.'))
          return
        }
        setLoadError(null)
        setCard(form)
        // Only the first time: a later reload must not replace what is being typed.
        if (!noteLoaded.current) setNote(form.internalNote ?? '')
        noteLoaded.current = true
      }),
    [id],
  )

  useEffect(() => {
    void load()
  }, [load])

  /** After anything changed: the card again, and the list behind it. */
  const changed = async (form?: OpsFormCard | null) => {
    if (form) setCard(form)
    else await load()
    router.refresh()
  }

  async function patch(key: string, body: Record<string, unknown>, fallback: string): Promise<boolean> {
    setBusy(key)
    setError(null)
    const result = await api<{ form?: OpsFormCard }>(`/api/ops-forms/${id}`, 'PATCH', body)
    setBusy(null)
    if (!result.ok) {
      setError(errorText(result, fallback))
      return false
    }
    await changed(result.data?.form)
    return true
  }

  async function saveNote() {
    if (!card || note.trim() === (card.internalNote ?? '')) return
    setNoteSaved(false)
    if (await patch('note', { internalNote: note }, 'ההערה לא נשמרה. נסו שוב.')) setNoteSaved(true)
  }

  async function setHandled(handled: boolean) {
    setBusy('handled')
    setError(null)
    const result = await api(`/api/ops-forms/${id}/handled`, 'POST', { handled })
    setBusy(null)
    if (!result.ok) return setError(errorText(result, 'הפעולה נכשלה. נסו שוב.'))
    await changed()
  }

  async function markStage(stageId: string | null) {
    setBusy(`stage:${stageId ?? ''}`)
    setError(null)
    const result = await api(`/api/ops-forms/${id}/stage`, 'POST', { stageId })
    setBusy(null)
    if (!result.ok) return setError(errorText(result, 'השלב לא נשמר. נסו שוב.'))
    await changed()
  }

  async function send(channel: Channel, to: string) {
    if (!card) return
    const key = `${channel}:${to}`
    const reminder = card.state !== 'draft'
    setBusy(key)
    const result = await api<OpsSendResult>(`/api/ops-forms/${id}/send`, 'POST', { channel, to, reminder, attemptKey: `${crypto.randomUUID()}:${channel}` })
    setBusy(null)
    const data = result.data
    if (!result.ok || !data?.ok) {
      setSendNotes((all) => ({ ...all, [key]: { tone: 'error', text: errorText(result, 'השליחה נכשלה. נסו שוב.') } }))
      // A send that failed is part of the story too.
      void load()
      return
    }
    if (data.whatsapp) {
      window.open(data.whatsapp.url, '_blank', 'noopener')
      setSendNotes((all) => ({ ...all, [key]: { tone: 'whatsapp', sendId: data.whatsapp!.sendId, url: data.whatsapp!.url } }))
    } else setSendNotes((all) => ({ ...all, [key]: { tone: 'ok', text: reminder ? '✓ התזכורת נשלחה' : '✓ נשלח' } }))
    await changed()
  }

  /** What the rep saw on their own phone after the chat opened. */
  async function confirmWhatsapp(key: string, sendId: string, sent: boolean) {
    setBusy(key)
    const result = await api(`/api/sends/${sendId}/confirm`, 'POST', { sent })
    setBusy(null)
    setSendNotes((all) => ({ ...all, [key]: result.ok ? { tone: sent ? 'ok' : 'error', text: sent ? '✓ סומן שנשלח' : 'סומן שלא נשלח' } : { tone: 'error', text: errorText(result, 'הסימון לא נשמר. נסו שוב.') } }))
    await changed()
  }

  /**
   * One file, saved under its own name. Fetched by script rather than by a
   * plain link: inside the CRM a download link is sent without the panel's
   * session and is refused, a fetch is not. A file too large to pass through
   * opens from storage on a short-lived link instead.
   */
  async function saveOne(file: { id: string; fileName: string; sizeBytes: number }) {
    setZipError(null)
    setSaving(file.id)
    try {
      if (file.sizeBytes > ZIP_MAX_BYTES) {
        const link = await api<{ url?: string }>(`/api/ops-forms/${id}/files/${file.id}?link=1`)
        if (!link.ok || !link.data?.url) throw new Error()
        window.open(link.data.url, '_blank', 'noopener')
        return
      }
      const response = await fetch(`/api/ops-forms/${id}/files/${file.id}?proxy=1`)
      if (!response.ok) throw new Error()
      const url = URL.createObjectURL(await response.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = file.fileName
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch {
      setZipError(`לא הצלחנו להוריד את "${file.fileName}". נסו שוב.`)
    } finally {
      setSaving(null)
    }
  }

  /**
   * Every file, fetched through the route that authorizes it, zipped in the
   * browser. One that fails stops the ZIP: a folder that looks whole and is not
   * is worse than an error. Files too large to pass through are not zipped but
   * downloaded on their own, and the note under the button says so.
   */
  async function downloadAll() {
    if (!card) return
    const all = card.files ?? []
    const large = all.filter((f) => f.sizeBytes > ZIP_MAX_BYTES)
    const files = all.filter((f) => f.sizeBytes <= ZIP_MAX_BYTES)
    for (const file of large) await saveOne(file)
    setZipNote(large.length ? `${large.length === 1 ? 'קובץ אחד גדול הורד' : `${large.length} קבצים גדולים הורדו`} בנפרד, מחוץ ל-ZIP.` : null)
    if (files.length === 0) return
    setZipError(null)
    setZip({ done: 0, total: files.length })
    try {
      // ponytail: one file at a time, all held in memory (up to 20 files of 25MB). Stream the ZIP if that ever hurts.
      const out: { name: string; bytes: Uint8Array }[] = []
      const used = new Set<string>()
      for (const [i, file] of files.entries()) {
        const response = await fetch(`/api/ops-forms/${id}/files/${file.id}?proxy=1`)
        if (!response.ok) throw new Error(`לא הצלחנו להוריד את "${file.fileName}". נסו שוב.`)
        // Two files of one name would overwrite each other when the ZIP is opened.
        const name = used.has(file.fileName) ? `${i + 1}-${file.fileName}` : file.fileName
        used.add(name)
        out.push({ name, bytes: new Uint8Array(await response.arrayBuffer()) })
        setZip({ done: i + 1, total: files.length })
      }
      const url = URL.createObjectURL(zipStore(out))
      const link = document.createElement('a')
      link.href = url
      link.download = `${(card.customerName ?? 'טופס תפעול').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'טופס תפעול'}.zip`
      link.click()
      // Revoked a moment later: some browsers start reading the blob only after click() returns.
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      setZipError(e instanceof Error && e.message.startsWith('לא הצלחנו') ? e.message : `ההורדה נכשלה${e instanceof Error && e.message ? ` (${e.message})` : ''}. נסו שוב.`)
    } finally {
      setZip(null)
    }
  }

  if (!card) {
    return (
      <Drawer open onClose={onClose} title="טופס תפעול">
        {loadError ? (
          <div className="space-y-3">
            <p role="alert" className={errorBox}>
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null)
                void load()
              }}
              className={secondary}
            >
              לנסות שוב
            </button>
          </div>
        ) : (
          <div className="animate-pulse space-y-4 motion-reduce:animate-none" role="status" aria-label="טוענים את הטופס">
            <div className="h-6 w-32 rounded-full bg-bg" />
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-2">
                <div className="h-3 w-24 rounded bg-bg" />
                <div className="h-5 w-3/4 rounded bg-bg" />
              </div>
            ))}
          </div>
        )}
      </Drawer>
    )
  }

  const closed = card.state === 'submitted' || card.state === 'handled'
  const missing = card.missing?.length ?? 0
  const files = card.files ?? []
  const contacts: { channel: Channel; to: string }[] = [...(card.phones ?? []).flatMap((to) => [{ channel: 'sms' as const, to }, { channel: 'whatsapp' as const, to }]), ...(card.emails ?? []).map((to) => ({ channel: 'email' as const, to }))]
  const addresses = [...(card.phones ?? []), ...(card.emails ?? [])]

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="block">
          <span className="block text-lg font-bold">{card.customerName ?? card.contactName ?? 'טופס תפעול'}</span>
          {card.orderNumber ? (
            <span className="block text-sm font-normal text-muted">
              הזמנה <span dir="ltr">{card.orderNumber}</span>
            </span>
          ) : null}
        </span>
      }
      footer={
        <div className="space-y-2">
          {error ? (
            <p role="alert" className={errorBox}>
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy === 'handled'} onClick={() => void setHandled(card.state !== 'handled')} className={card.state === 'handled' ? secondary : primary}>
              {busy === 'handled' ? 'שומרים…' : card.state === 'handled' ? 'פתיחה מחדש' : 'השליחה בוצעה, סיום תפעול'}
            </button>
            <CopyButton text={card.link} label="העתקת הקישור" />
            <a href={`${card.link}?preview=1`} target="_blank" rel="noopener noreferrer" className={textLink}>
              צפייה כמו הלקוח
            </a>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        <div>
          <StateChip state={card.state} stage={card.stage} when={relative(card.lastActivityAt)} />
          {card.note ? <p className="mt-1 text-sm text-muted">{card.note}</p> : null}
          {missing > 0 && !closed ? <p className="mt-3 rounded-lg border border-line bg-bg px-3 py-2 text-sm text-fg">הלקוח עוד לא סיים: {missing === 1 ? 'חסר פרט אחד' : `חסרים ${missing} פרטים`}</p> : null}
        </div>

        {(card.state === 'submitted' || card.state === 'handled' || card.stageId) && (card.stages?.length ?? 0) > 0 ? (
          <section aria-labelledby="ops-stage">
            <h3 id="ops-stage" className={heading}>
              שלב העבודה
            </h3>
            {/* The stages in their order; the current one is pressed. "השליחה בוצעה" below closes the form. */}
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="שלב העבודה">
              {[{ id: null as string | null, label: 'הושלם, מחכה לנו' }, ...(card.stages ?? [])].map((stage) => {
                const current = (card.stageId ?? null) === stage.id && card.state !== 'handled'
                return (
                  <button
                    key={stage.id ?? 'base'}
                    type="button"
                    aria-pressed={current}
                    disabled={card.state === 'handled' || busy !== null}
                    onClick={() => void markStage(stage.id)}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm transition disabled:opacity-60 ${current ? 'border-indigo-700 bg-indigo-700 font-semibold text-white' : 'border-line bg-surface text-fg hover:border-brand'}`}
                  >
                    {current ? <span aria-hidden="true">✓</span> : null}
                    {busy === `stage:${stage.id ?? ''}` ? 'שומרים…' : stage.label}
                  </button>
                )
              })}
            </div>
            {card.state === 'handled' ? <p className="mt-2 text-sm text-muted">התפעול הסתיים. כדי לשנות שלב, פתחו את הטופס מחדש.</p> : null}
          </section>
        ) : null}

        <dl className="space-y-4">
          {(card.answers ?? []).map((answer) => (
            <div key={answer.id}>
              <dt className="text-sm text-muted">
                {answer.label}
                {answer.removed ? <span className="ms-2 rounded-full bg-bg px-2 py-0.5 text-xs">שאלה שהוסרה</span> : null}
              </dt>
              <dd className={`mt-0.5 whitespace-pre-line break-words text-base ${answer.value ? 'text-fg' : 'text-muted'}`}>{answer.value || 'לא מולא'}</dd>
            </div>
          ))}
        </dl>

        <section aria-labelledby="ops-files">
          <h3 id="ops-files" className={heading}>
            קבצים
          </h3>
          {files.length === 0 ? (
            <p className="mt-1 text-sm text-muted">הלקוח לא צירף קבצים.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {files.map((file) => (
                <li key={file.id}>
                  <button type="button" onClick={() => void saveOne(file)} disabled={saving === file.id} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-line px-3 text-sm text-fg hover:border-brand disabled:opacity-60">
                    <span dir="ltr" className="min-w-0 truncate">
                      {file.fileName}
                    </span>
                    <span className="shrink-0 font-semibold text-brand">{saving === file.id ? 'מוריד…' : 'הורדה'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {files.length > 1 ? (
            <button type="button" disabled={zip !== null} onClick={() => void downloadAll()} aria-live="polite" className={textLink}>
              {zip ? `מוריד ${zip.done} מתוך ${zip.total}…` : 'הורדת הכול כקובץ אחד'}
            </button>
          ) : null}
          {zipError ? (
            <p role="alert" className="text-sm text-red-800">
              {zipError}
            </p>
          ) : null}
          {zipNote ? (
            <p role="status" className="text-sm text-muted">
              {zipNote}
            </p>
          ) : null}
        </section>

        <section aria-labelledby="ops-contacts">
          <h3 id="ops-contacts" className={heading}>
            אנשי קשר
          </h3>
          {card.contactName ? <p className="mt-1 text-sm text-fg">{card.contactName}</p> : null}
          {addresses.length === 0 ? (
            <p className="mt-1 text-sm text-muted">אין טלפון או מייל. אפשר להעתיק את הקישור ולשלוח אותו בעצמכם.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {addresses.map((to) => (
                <li key={to} className="rounded-lg border border-line px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <span dir="ltr" className="break-all text-sm text-fg">
                      {to.includes('@') ? to : (toIsraeliNationalFormat(to) ?? to)}
                    </span>
                    {closed ? null : (
                      <span className="flex flex-wrap gap-x-2">
                        {contacts
                          .filter((c) => c.to === to)
                          .map(({ channel }) => {
                            const key = `${channel}:${to}`
                            return (
                              <button key={key} type="button" disabled={busy === key} onClick={() => void send(channel, to)} className={textLink}>
                                {busy === key ? 'שולחים…' : `${card.state === 'draft' ? 'שליחה' : 'תזכורת'} ב${channel === 'sms' ? '־SMS' : CHANNEL_WORD[channel]}`}
                              </button>
                            )
                          })}
                      </span>
                    )}
                  </div>
                  {contacts
                    .filter((c) => c.to === to)
                    .map(({ channel }) => {
                      const key = `${channel}:${to}`
                      const n = sendNotes[key]
                      if (!n) return null
                      if (n.tone !== 'whatsapp')
                        return (
                          <p key={key} role={n.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${n.tone === 'error' ? 'text-red-800' : 'text-green-800'}`}>
                            {n.text}
                          </p>
                        )
                      return (
                        <div key={key} className="mt-1 flex flex-wrap items-center gap-2 text-sm text-fg">
                          <span>הוואטסאפ נפתח אצלכם. נשלח?</span>
                          <button type="button" disabled={busy === key} onClick={() => void confirmWhatsapp(key, n.sendId, true)} className={secondary}>
                            כן, נשלח
                          </button>
                          <button type="button" disabled={busy === key} onClick={() => void confirmWhatsapp(key, n.sendId, false)} className={secondary}>
                            לא נשלח
                          </button>
                          <a href={n.url} target="_blank" rel="noopener noreferrer" className={textLink}>
                            לא נפתח? לחצו כאן
                          </a>
                        </div>
                      )
                    })}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="ops-timeline">
          <h3 id="ops-timeline" className={heading}>
            מה קרה עד עכשיו
          </h3>
          <ul className="mt-2 space-y-1.5 text-sm text-muted">
            {(card.timeline ?? []).map((item, i) => (
              <li key={`${item.at}-${i}`}>
                <bdi dir="ltr" className="font-semibold text-fg">{formatWhen(item.at)}</bdi> {item.text}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="ops-auto">
          <div className="flex items-center justify-between gap-3">
            <h3 id="ops-auto" className={heading}>
              תזכורות אוטומטיות
            </h3>
            <Switch checked={card.autoReminders} disabled={busy === 'auto'} onChange={(autoReminders) => void patch('auto', { autoReminders }, 'השינוי לא נשמר. נסו שוב.')} label="תזכורות אוטומטיות" />
          </div>
          <p className="text-sm text-muted">
            {closed ? (card.state === 'handled' ? 'אין צורך: התפעול הסתיים.' : 'אין צורך: הלקוח כבר שלח את הטופס.') : card.nextReminderAt ? `התזכורת הבאה: ${formatWhen(card.nextReminderAt)}` : card.autoReminders ? 'אין עוד תזכורות בדרך.' : 'כבויות. הלקוח יקבל תזכורת רק אם תשלחו אחת.'}
          </p>
        </section>

        <label className="block">
          <span className={heading}>
            הערה פנימית <span className="font-normal text-muted">(הלקוח לא רואה)</span>
          </span>
          <textarea
            value={note}
            onChange={(e) => {
              setNote(e.target.value)
              setNoteSaved(false)
            }}
            onBlur={() => void saveNote()}
            rows={3}
            maxLength={2000}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-fg outline-none focus:border-brand"
          />
          <span role="status" className="block min-h-5 text-sm text-green-800">
            {busy === 'note' ? <span className="text-muted">שומרים…</span> : noteSaved ? '✓ נשמר' : ''}
          </span>
        </label>
      </div>
    </Drawer>
  )
}
