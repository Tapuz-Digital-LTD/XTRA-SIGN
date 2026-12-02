/**
 * XTRA Sign inside the CRM.
 *
 * The CRM hosts a small panel of ours; the panel frames our `/embed/*` pages.
 * `SIGN_EMBED_ANCESTORS` names the origins allowed to do that framing (the
 * address the CRM serves our panel from), separated by spaces or commas.
 * Empty means nobody: the pages then refuse to be framed at all.
 */
export function embedAncestors(value = process.env.SIGN_EMBED_ANCESTORS): string[] {
  return [
    ...new Set(
      (value ?? '')
        .split(/[\s,]+/)
        .map((entry) => {
          try {
            return entry ? new URL(entry).origin : null
          } catch {
            return null
          }
        })
        .filter((origin): origin is string => Boolean(origin) && origin !== 'null'),
    ),
  ]
}

/**
 * Whether a message really comes from our own CRM panel.
 *
 * The CRM serves every component of an app from an origin of its own,
 * `https://<version>-<component id>.apps.fireberry.com`, and the frame-ancestors
 * rule can only say `*.apps.fireberry.com`, which every other developer's app
 * also matches. So the framing rule is not the gate: a framed page stays inert
 * until a message arrives from an origin that is exactly one of ours, and those
 * are named here by component id (`SIGN_EMBED_PANELS`), never by wildcard.
 * Plain origins (a local demo) are matched exactly.
 */
export function embedPanels(value = process.env.SIGN_EMBED_PANELS): string[] {
  return (value ?? '').split(/[\s,]+/).filter((id) => /^[0-9a-f-]{36}$/.test(id))
}

/** Exact origins whose messages are answered: only a local demo's. In production the panel is known by component id alone. */
export const embedDemoOrigins = (): string[] => (process.env.NODE_ENV === 'production' ? [] : embedAncestors())

export function isPanelOrigin(origin: string, exact: string[], panels: string[]): boolean {
  if (exact.includes(origin) && !origin.includes('*')) return true
  const match = /^https:\/\/\d+-([0-9a-f-]{36})\.apps\.fireberry\.com$/.exec(origin)
  return Boolean(match && panels.includes(match[1]))
}

/** What the panel and our framed page say to each other. One vocabulary, both sides. */
export const EMBED_MESSAGES = {
  /** frame → panel: "I am loaded, tell me where I am". */
  ready: 'xtra-sign:ready',
  /** panel → frame: the CRM record and what it already knows about the customer. */
  context: 'xtra-sign:context',
  /** frame → panel: "write this nonce into the CRM as the signed-in user". */
  prove: 'xtra-sign:prove',
  /** panel → frame: the nonce is written (or could not be). */
  proved: 'xtra-sign:proved',
  /** frame → panel: "take the CRM to this record" (when the panel says it can). */
  navigate: 'xtra-sign:navigate',
} as const

/** A record's page in the CRM, for when the panel cannot take the CRM there itself (outside it, or an older panel). */
export const fireberryRecordUrl = (objectType: number, id: string) => `https://app.fireberry.com/app/record/${objectType}/${encodeURIComponent(id)}`

export type EmbedContext = {
  recordId: string | null
  objectType: number | null
  userName: string | null
  /** The panel can move the CRM to another record without reloading it. */
  canNavigate?: boolean
  /** Dev stand-in only: who the harness says is signed in. Ignored where the CRM can be asked. */
  userEmail?: string | null
  /** Dev stand-in only: what the demo page says the supplier card holds. Where the CRM can be asked, the server reads the card itself. */
  supplier?: { name?: string | null; contactName?: string | null; phone?: string | null; email?: string | null }
  prefill?: { customerName?: string | null; orderNumber?: string | null; contactName?: string | null; phones?: string[]; emails?: string[] }
}
