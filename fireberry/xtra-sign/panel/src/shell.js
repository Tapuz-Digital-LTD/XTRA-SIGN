/**
 * The CRM panel: a frame around XTRA Sign, and the go-between for the two
 * things only the CRM side can do — say which record is on screen, and prove
 * to XTRA Sign who is signed in (by writing its nonce into the CRM as that
 * person). Everything a person sees is XTRA Sign's own page.
 *
 * `crm` is the real SDK in the CRM and a stand-in on the local demo page:
 *   context()        → { recordId, objectType, userName, userEmail?, prefill? }
 *   prove(type, n)   → writes the nonce; resolves true when it is written
 *   navigate(type, id) → takes the CRM to that record (optional)
 */
const MESSAGES = { ready: 'xtra-sign:ready', context: 'xtra-sign:context', prove: 'xtra-sign:prove', proved: 'xtra-sign:proved', navigate: 'xtra-sign:navigate' }

/** Which XTRA Sign page belongs to where the panel sits: a record of a known kind, or the area in the menu. */
const PAGES = { 13: '/embed/ops/record', 1000: '/embed/suppliers/record' }
const AREA = '/embed/ops'

export function mountPanel(root, signUrl, crm) {
  const origin = new URL(signUrl).origin
  const note = (text) => {
    root.innerHTML = ''
    const p = document.createElement('p')
    p.className = 'xs-note'
    p.textContent = text
    root.append(p)
  }

  let context = null
  const ready = Promise.resolve(crm.context()).then((value) => (context = value))

  ready.then(
    () => {
      const frame = document.createElement('iframe')
      frame.title = 'XTRA Sign'
      // "Copy the link" is a button inside the frame.
      frame.allow = 'clipboard-write'
      frame.src = origin + (context.recordId ? (PAGES[context.objectType] ?? AREA) : AREA)
      root.innerHTML = ''
      root.append(frame)

      const onMessage = async (event) => {
        // Only XTRA Sign's own page, in our own frame, is answered.
        if (event.origin !== origin || event.source !== frame.contentWindow) return
        const reply = (message) => frame.contentWindow?.postMessage(message, origin)
        if (event.data?.type === MESSAGES.ready) reply({ type: MESSAGES.context, context: { ...context, canNavigate: typeof crm.navigate === 'function' } })
        // "Take the CRM to this record": a number and an id, nothing else is passed on.
        if (event.data?.type === MESSAGES.navigate && Number.isInteger(event.data.objectType) && typeof event.data.recordId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(event.data.recordId)) {
          Promise.resolve(crm.navigate?.(event.data.objectType, event.data.recordId)).catch(() => undefined)
        }
        if (event.data?.type === MESSAGES.prove && typeof event.data.nonce === 'string') {
          const proof = await Promise.resolve(crm.prove(event.data.objectType, event.data.nonce)).catch((error) => ({ ok: false, error: String(error?.message ?? error).slice(0, 200) }))
          const ok = proof === true || proof?.ok === true
          reply({ type: MESSAGES.proved, ok, error: ok ? undefined : proof?.error })
        }
      }
      window.addEventListener('message', onMessage)
    },
    () => note('לא הצלחנו להתחבר ל-Fireberry. רעננו את העמוד.'),
  )
}
