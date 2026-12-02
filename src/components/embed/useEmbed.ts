'use client'

import { useEffect, useRef, useState } from 'react'
import { EMBED_MESSAGES, isPanelOrigin, type EmbedContext } from '@/lib/embed'

/**
 * The framed page's side of the conversation with our CRM panel.
 *
 * It asks the panel where it is, and, when nobody is signed in yet, has the
 * panel prove to the server who is signed in to the CRM (see
 * server/embed/handshake.ts). Only messages from the panel's own origin, sent
 * by the window directly above us, are listened to.
 */
export type EmbedState =
  | { status: 'waiting' }
  | { status: 'connecting' }
  | { status: 'ready'; context: EmbedContext; panelOrigin: string }
  | { status: 'failed'; message: string }

const NO_PANEL = 'העמוד הזה נפתח מתוך Fireberry.'
const BLOCKED = 'הדפדפן חוסם את החיבור בתוך Fireberry (עוגיות צד שלישי). פנו למנהל המערכת כדי להתיר אותן.'

export function useEmbed({ signedIn, origins, panels, retried }: { signedIn: boolean; origins: string[]; /** Our CRM components, by id. */ panels: string[]; /** We already signed in once on this load and the cookie did not come back. */ retried: boolean }): EmbedState {
  const [state, setState] = useState<EmbedState>(!signedIn && retried ? { status: 'failed', message: BLOCKED } : { status: 'waiting' })
  const nonce = useRef<string | null>(null)
  const context = useRef<EmbedContext | null>(null)

  useEffect(() => {
    if (!signedIn && retried) return
    const post = (body: Record<string, unknown>) => fetch('/api/embed/handshake', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const fail = (message = 'לא הצלחנו להתחבר. רעננו את העמוד ונסו שוב.') => setState({ status: 'failed', message })

    async function onMessage(event: MessageEvent) {
      if (event.source !== window.parent || !isPanelOrigin(event.origin, origins, panels)) return
      const data = event.data as { type?: string; context?: EmbedContext; ok?: boolean; error?: string } | null
      if (data?.type === EMBED_MESSAGES.context && data.context && !context.current) {
        context.current = data.context
        if (signedIn) return setState({ status: 'ready', context: data.context, panelOrigin: event.origin })
        setState({ status: 'connecting' })
        try {
          const started = await post({ step: 'start' })
          const body = (await started.json().catch(() => null)) as { nonce?: string; objectType?: number | null; error?: { message?: string } } | null
          if (!started.ok || !body?.nonce) return fail(body?.error?.message)
          nonce.current = body.nonce
          window.parent.postMessage({ type: EMBED_MESSAGES.prove, nonce: body.nonce, objectType: body.objectType ?? null }, event.origin)
        } catch {
          fail()
        }
      }
      if (data?.type === EMBED_MESSAGES.proved && nonce.current) {
        const mine = nonce.current
        nonce.current = null
        // The CRM refused to let this user write the proof: refreshing will not change that, an administrator has to.
        if (data.ok === false) return fail(`Fireberry לא אישרה את הזיהוי${data.error ? ` (${data.error})` : ''}. ייתכן שלתפקיד שלכם אין הרשאה ליצור רשומות ב"אימותי XTRA Sign". פנו למנהל ה-Fireberry.`)
        try {
          const done = await post({ step: 'finish', nonce: mine, userName: context.current?.userName, userEmail: context.current?.userEmail })
          if (!done.ok) return fail(((await done.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message)
          // A real load: the session cookie was just set, and the page is rendered on the server.
          const url = new URL(window.location.href)
          url.searchParams.set('connected', '1')
          window.location.replace(url)
        } catch {
          fail()
        }
      }
    }
    window.addEventListener('message', onMessage)
    // Nothing of ours is in this message, so it may go to whoever framed us; only an allowed origin is answered.
    window.parent.postMessage({ type: EMBED_MESSAGES.ready }, '*')
    // Opened on its own, or framed by someone we do not answer: nobody will reply.
    const timer = window.setTimeout(() => setState((s) => (s.status === 'waiting' ? { status: 'failed', message: NO_PANEL } : s)), window.parent === window ? 300 : 8000)
    return () => {
      window.removeEventListener('message', onMessage)
      window.clearTimeout(timer)
    }
  }, [signedIn, origins, panels, retried])

  return state
}
