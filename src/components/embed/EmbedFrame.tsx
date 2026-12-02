'use client'

import { useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'
import { EMBED_MESSAGES, type EmbedContext } from '@/lib/embed'
import { useEmbed } from './useEmbed'

/**
 * Everything an embedded page shows before its own content: waiting for the
 * CRM panel, signing in behind the scenes, and what went wrong if it did.
 *
 * `needsRecord`: the page is about one CRM record and does not know which yet,
 * so once the panel says, the record's id goes into the address and the server
 * renders that record's page. (An id only. What the record knows about the
 * customer never travels in the address.)
 */
export function EmbedFrame({ signedIn, origins, panels, retried, needsRecord, children }: { signedIn: boolean; origins: string[]; panels: string[]; retried: boolean; needsRecord?: boolean; publicUrl?: string; children: (context: EmbedContext, openRecord: (objectType: number, id: string) => boolean) => ReactNode }) {
  const state = useEmbed({ signedIn, origins, panels, retried })
  const router = useRouter()
  const recordId = state.status === 'ready' ? state.context.recordId : null

  useEffect(() => {
    if (needsRecord && recordId) router.replace(`?ref=${encodeURIComponent(recordId)}`)
  }, [needsRecord, recordId, router])

  if (state.status === 'failed') {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-center" role="alert">
        <div className="max-w-sm">
          <p className="text-base font-semibold text-fg">לא הצלחנו לפתוח את XTRA Sign כאן</p>
          <p className="mt-2 text-sm text-muted">{state.message}</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-fg hover:border-brand">
            ניסיון נוסף
          </button>
        </div>
      </div>
    )
  }
  if (state.status !== 'ready' || (needsRecord && recordId)) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6" role="status" aria-live="polite">
        <span className="size-5 animate-spin rounded-full border-2 border-line border-t-brand motion-reduce:animate-none" aria-hidden="true" />
        <span className="ms-3 text-sm text-muted">{state.status === 'connecting' ? 'מתחברים דרך Fireberry…' : 'טוען…'}</span>
      </div>
    )
  }
  if (needsRecord) {
    return <p className="p-6 text-center text-sm text-muted">החלונית הזו מוצגת בתוך הצעת מחיר.</p>
  }
  const { context, panelOrigin } = state
  /** Moves the CRM itself to a record, when the panel can; false = let the plain link do it. */
  const openRecord = (objectType: number, id: string) => {
    if (!context.canNavigate || window.parent === window) return false
    window.parent.postMessage({ type: EMBED_MESSAGES.navigate, objectType, recordId: id }, panelOrigin)
    return true
  }
  return <>{children(context, openRecord)}</>
}
