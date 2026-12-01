import { and, eq, gt, isNull } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { getDb, schema } from '@/server/db'
import { generateToken, hashToken } from './tokens'

/**
 * The `__Host-` prefix is enforced by the browser: the cookie must be Secure,
 * have no Domain, and Path=/. That makes it impossible for a sibling subdomain
 * to write a session cookie our app would then read — the gap SameSite leaves
 * open. It requires HTTPS, so development keeps the plain name.
 */
export const SESSION_COOKIE =
  process.env.NODE_ENV === 'production' ? '__Host-xtra_sign_session' : 'xtra_sign_session'
const SESSION_TTL_MS = 12 * 60 * 60 * 1000

/**
 * The session of someone working inside the CRM's frame.
 *
 * The ordinary cookie is SameSite=Lax and so never travels inside another
 * site's frame. This one is SameSite=None and Partitioned: the browser keeps
 * it in a jar keyed by the top-level site, so it exists only while the page
 * around us is the CRM, and no other site can make a request that carries it.
 * It is honoured only by the surfaces that ask for it (`getStaff`), never by
 * the dashboard.
 */
export const EMBED_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-xtra_sign_embed' : 'xtra_sign_embed'
const EMBED_TTL_MS = 30 * 24 * 60 * 60 * 1000

export type StaffSession = {
  userId: string
  organizationId: string
  email: string
  name: string
  isAdmin: boolean
  /** The organization's owner: the one account that may delete anything outright. */
  isOwner?: boolean
}

/**
 * Issues a session and sets the cookie.
 *
 * The cookie value is the raw token; only its hash reaches the database. It is
 * HttpOnly so script cannot read it, SameSite=Lax so a cross-site form post
 * cannot ride it (which is what makes the mutating routes CSRF-safe), and
 * Secure outside development.
 */
export async function createSession(userId: string, kind: 'web' | 'embed' = 'web'): Promise<void> {
  const db = getDb()
  const token = generateToken()
  const embed = kind === 'embed'
  const expiresAt = new Date(Date.now() + (embed ? EMBED_TTL_MS : SESSION_TTL_MS))

  await db.insert(schema.userSessions).values({
    userId,
    sessionHash: hashToken(token),
    kind,
    expiresAt,
  })

  const store = await cookies()
  store.set(embed ? EMBED_COOKIE : SESSION_COOKIE, token, {
    httpOnly: true,
    // SameSite=None is only accepted with Secure; browsers treat localhost as secure.
    secure: embed || process.env.NODE_ENV === 'production',
    sameSite: embed ? 'none' : 'lax',
    ...(embed ? { partitioned: true } : {}),
    path: '/',
    expires: expiresAt,
  })
}

/**
 * The current staff session, or null.
 *
 * Expiry is enforced in the query rather than by reading a row and comparing —
 * an expired row must never be returned at all.
 */
export async function getSession(): Promise<StaffSession | null> {
  return sessionFrom(SESSION_COOKIE, 'web')
}

/**
 * The dashboard session, or the one opened from inside the CRM. Only the
 * surfaces the CRM panel uses call this; everything else keeps `getSession`.
 */
export async function getStaff(): Promise<StaffSession | null> {
  return (await getSession()) ?? (await sessionFrom(EMBED_COOKIE, 'embed'))
}

export async function requireStaff(): Promise<StaffSession> {
  const session = await getStaff()
  if (!session) throw new UnauthorizedError()
  return session
}

async function sessionFrom(cookie: string, kind: 'web' | 'embed'): Promise<StaffSession | null> {
  const store = await cookies()
  const token = store.get(cookie)?.value
  if (!token) return null

  const db = getDb()
  const rows = await db
    .select({
      userId: schema.users.id,
      organizationId: schema.users.organizationId,
      email: schema.users.email,
      name: schema.users.name,
      isAdmin: schema.users.isAdmin,
      ownerUserId: schema.organizations.ownerUserId,
    })
    .from(schema.userSessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.userSessions.userId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.users.organizationId))
    .where(
      and(
        eq(schema.userSessions.sessionHash, hashToken(token)),
        // A cookie only opens the kind of session it was issued for.
        eq(schema.userSessions.kind, kind),
        gt(schema.userSessions.expiresAt, new Date()),
        // A disabled account stops working on the next request, not when its
        // session happens to expire. Disabling deletes existing sessions too;
        // this is the belt to that pair of braces.
        isNull(schema.users.disabledAt),
      ),
    )
    .limit(1)

  const row = rows[0]
  if (!row) return null
  const { ownerUserId, ...session } = row
  return { ...session, isOwner: ownerUserId === row.userId }
}

export async function destroySession(): Promise<void> {
  const store = await cookies()
  const token = store.get(SESSION_COOKIE)?.value
  if (token) {
    await getDb()
      .delete(schema.userSessions)
      .where(eq(schema.userSessions.sessionHash, hashToken(token)))
  }
  store.delete(SESSION_COOKIE)
}

/** Throws rather than returning null, so a forgotten check cannot read as "no user". */
export async function requireSession(): Promise<StaffSession> {
  const session = await getSession()
  if (!session) throw new UnauthorizedError()
  return session
}

export class UnauthorizedError extends Error {
  readonly status = 401
  constructor() {
    super('unauthorized')
  }
}

/** Admin-only actions throw this; routes map it to 403. */
export class NotAdminError extends Error {
  status = 403
  constructor() {
    super('admin required')
  }
}

export function requireAdmin(session: StaffSession): void {
  if (!session.isAdmin) throw new NotAdminError()
}

export class ForbiddenError extends Error {
  readonly status = 403
  constructor() {
    super('forbidden')
  }
}
