import { sql } from 'drizzle-orm'
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Every table carries organizationId from day one even though the UI exposes no
 * organizations yet. Adding a tenant column later means backfilling every row
 * and auditing every query; having it unused costs one column.
 *
 * All timestamps are `timestamptz`. `timestamp` without a zone stores whatever
 * the session offset happens to be, and a signature time that is silently an
 * hour off is not a defensible record.
 */

export const agreementStatus = pgEnum('agreement_status', [
  'draft',
  'sent',
  'viewed',
  'signed',
  'declined',
  'expired',
  'canceled',
])

export const fieldOwner = pgEnum('field_owner', ['sender', 'signer'])

export const fieldType = pgEnum('field_type', [
  'signature',
  'full_name',
  'text',
  'number',
  'date',
  'checkbox',
  'select',
  'email',
  'phone',
  'file',
])

/** Two levels, as agreed. Anything finer is a permission system nobody asked for. */
export const userRole = pgEnum('user_role', ['admin', 'user'])

export const companyKind = pgEnum('company_kind', ['supplier', 'customer'])
export const deliveryChannel = pgEnum('delivery_channel', ['email', 'sms'])

export const deliveryStatus = pgEnum('delivery_status', ['queued', 'sent', 'failed'])

/**
 * The organization using XTRA Sign, and the details that appear on the
 * documents it sends.
 *
 * One source for "our" side of every agreement. Templates and the assistant
 * both read it, so the legal name and company number are never typed into a
 * prompt or hard-coded — changing them here changes every document made after.
 */
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  /** The name that belongs on a contract, when it differs from the everyday one. */
  legalName: text('legal_name'),
  taxId: text('tax_id'),
  address: text('address'),
  phone: text('phone'),
  email: text('email'),
  website: text('website'),
  /** A URL for the letterhead; images are embedded when a document is rendered. */
  logoUrl: text('logo_url'),
  /**
   * The brand kit a designed document follows.
   *
   * Held here rather than described in a prompt, so "design it in XTRA's
   * colours" resolves to the same values every time and can be corrected in one
   * place when the brand changes.
   */
  brandPrimary: text('brand_primary'),
  brandAccent: text('brand_accent'),
  brandFont: text('brand_font'),
  footerText: text('footer_text'),
  /** The one account that may delete anything outright — the organization's owner. */
  ownerUserId: uuid('owner_user_id'),
  /**
   * Where event emails go and which events send them, as
   * `{ emails: string[], events: Record<string, boolean> }`. In a column
   * rather than a table because there is one organization per row and the
   * whole object is read and written together from one settings screen.
   */
  notificationPrefs: jsonb('notification_prefs'),
  /** The operations form's default questions and who is emailed when a
   * customer finishes one, as `{ questions, recipients }`. Null = the defaults in code. */
  opsFormConfig: jsonb('ops_form_config'),
  /** The agreement engine's settings: { officeEmail }. */
  contractConfig: jsonb('contract_config'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * A supplier or a customer the organization signs agreements with.
 *
 * Exists so a document is filed under the party it concerns rather than living
 * in one flat list of everything ever sent. "McDonald's" is a company;
 * every agreement with them hangs off this row, and its page is where they are
 * managed — signed copies downloaded, a new one started.
 *
 * `kind` splits the two spaces the UI keeps apart: suppliers in one place,
 * customers in another. Everything else is contact detail an operator fills in
 * over time, all optional so a company can be created from just a name.
 */
export const companies = pgTable(
  'companies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    kind: companyKind('kind').notNull(),
    name: text('name').notNull(),
    /** ח.פ / ע.מ — the company's registration number, free text. */
    taxId: text('tax_id'),
    contactName: text('contact_name'),
    /** Stored as given; used to prefill a recipient, not as a login credential. */
    contactPhone: text('contact_phone'),
    contactEmail: text('contact_email'),
    notes: text('notes'),
    /**
     * Links this company to a record in the external CRM, so a signed agreement
     * can be pushed straight onto the right supplier/customer there.
     *
     * `crmRecordId` is the record's GUID in the CRM. `crmObjectType` is the
     * CRM's object number; when null it is derived from `kind` (customer → the
     * CRM's account object, supplier → its vendor object), which is the common
     * case — an operator normally only pastes the record id.
     */
    crmRecordId: text('crm_record_id'),
    crmObjectType: integer('crm_object_type'),
    address: text('address'),
    /**
     * Where the record first came from — 'crm' when imported from Fireberry,
     * 'xtra' when created here. Kept for audit only: whether a record is shown
     * as CRM-linked is decided by crmRecordId, not by this, because a local
     * record can later be linked to the CRM.
     */
    source: text('source').default('xtra').notNull(),
    crmSyncedAt: timestamp('crm_synced_at', { withTimezone: true }),
    /** Soft delete: agreements keep pointing at the company they were filed under. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * Out of the active lists but not gone: the record, its agreements and
     * their signed files stay exactly as they are. Archiving is how a record
     * with signed history is tidied away; deleting is reserved for records
     * with nothing behind them.
     */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('companies_org_kind_idx').on(t.organizationId, t.kind),
    // A Fireberry record maps to exactly one company. Object type is part of the
    // key so a customer (object 1) and a supplier (object 1000) that happen to
    // share a GUID are still distinct. Partial: local records (null id) are free.
    uniqueIndex('companies_crm_unique')
      .on(t.organizationId, t.crmObjectType, t.crmRecordId)
      .where(sql`${t.crmRecordId} is not null`),
  ],
)

/**
 * The high-water mark for the Fireberry read-sync, per organization and object.
 *
 * Holds the latest `modifiedon` already imported, so the next sync asks Fireberry
 * only for records changed since then instead of pulling everything again.
 */
export const crmSyncState = pgTable(
  'crm_sync_state',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    objectType: integer('object_type').notNull(),
    /** Fireberry's `modifiedon` of the newest record imported, as its raw string. */
    watermark: text('watermark'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('crm_sync_state_unique').on(t.organizationId, t.objectType)],
)

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    email: text('email').notNull(),
    name: text('name').notNull(),
    /**
     * The login identity. There are no passwords: a person proves who they are
     * by holding the SIM, so the phone number is the credential and must be
     * unique across the whole system, not merely within an organization.
     *
     * Stored in the E.164 form `normalizeIsraeliPhone` produces, so that
     * `05X-XXX-XXXX`, `+9725X...` and `9725X...` cannot become three accounts.
     */
    phone: text('phone').notNull(),
    role: userRole('role').default('user').notNull(),
    isAdmin: boolean('is_admin').default(false).notNull(),
    /** Set to lock an account out. Never delete a user: audit rows reference them. */
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email), uniqueIndex('users_phone_unique').on(t.phone)],
)

/**
 * A pending invitation. Only the hash is stored, so a database dump is not a
 * set of working invitations.
 */
/**
 * Rate limit counters.
 *
 * In the database rather than in process memory because production runs several
 * tasks: an in-memory counter multiplies every limit by the task count and
 * resets on deploy, which is when someone is most likely to be hammering the
 * login form.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bucket: text('bucket').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').default(0).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('rate_limits_bucket_window_unique').on(t.bucket, t.windowStart),
    index('rate_limits_expiry_idx').on(t.expiresAt),
  ],
)

/**
 * Admin actions worth being able to answer questions about later: who invited
 * whom, who disabled an account, who changed a role.
 *
 * Separate from auditEvents, which is scoped to one agreement.
 */
export const adminAuditEvents = pgTable(
  'admin_audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    type: text('type').notNull(),
    actorEmail: text('actor_email').notNull(),
    targetEmail: text('target_email'),
    ip: text('ip'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('admin_audit_org_idx').on(t.organizationId, t.createdAt)],
)

/**
 * Staff login sessions. Only a hash is stored: a database dump must not be a
 * set of usable sessions. The browser holds an opaque HttpOnly cookie.
 */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    sessionHash: text('session_hash').notNull(),
    /** 'web' = the dashboard's own login; 'embed' = opened from inside the CRM, and honoured only by the embed surfaces. */
    kind: text('kind').default('web').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('user_sessions_hash_unique').on(t.sessionHash)],
)

/**
 * A one-time proof that a browser is signed in to the CRM. We hand out a
 * nonce, the CRM panel writes it into a CRM record as the signed-in user, and
 * we read back who created that record. Only the hash is kept.
 */
export const embedHandshakes = pgTable(
  'embed_handshakes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nonceHash: text('nonce_hash').notNull(),
    /** Hash of a secret only the browser that asked holds (a cookie), so a nonce read off the CRM record is useless to anyone else. */
    bindingHash: text('binding_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('embed_handshakes_nonce_unique').on(t.nonceHash)],
)

/**
 * A pending SMS login code.
 *
 * Deliberately its own table rather than a column on `users` or a reuse of
 * `otp_challenges`. `otp_challenges` belongs to a signer and is referenced by
 * the signing audit trail, which carries legal weight; entangling staff logins
 * with it would put two unrelated state machines in one row and make the
 * signer's evidence harder to reason about.
 */
export const loginChallenges = pgTable(
  'login_challenges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    resendCount: integer('resend_count').default(0).notNull(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('login_challenges_user_idx').on(t.userId)],
)

export const templates = pgTable(
  'templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    /** The composer's source text, or null when the template wraps an uploaded file. */
    content: jsonb('content'),
    /** The PDF every document made from this template starts as. Copied, never shared. */
    sourceFileKey: text('source_file_key'),
    /**
     * The field layout, as a snapshot of the same shape the editor saves. Copied
     * onto each new document through the same validation the editor's autosave
     * goes through, so a template cannot smuggle in what the editor refuses.
     */
    fields: jsonb('fields'),
    /** The canvas document this template was designed from, when it was. */
    canvasDocument: jsonb('canvas_document'),
    pageCount: integer('page_count'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** Soft: agreements keep pointing at the template they were made from. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /** 'crm' when imported from Fireberry; null for one made here. */
    source: text('source'),
    /** The Fireberry PrintTemplate this was imported from. */
    crmTemplateId: text('crm_template_id'),
    /** That template's `modifiedon` at the moment of import — provenance, not a watermark. */
    crmModifiedOn: text('crm_modified_on'),
    /**
     * SHA-256 of the raw `templatebody` as fetched, before sanitising.
     *
     * This is what makes a version a version. Identity is (template, content),
     * so re-importing unchanged content is refused while an edited template
     * imports as a new row and the old one is left exactly as it was.
     */
    crmContentHash: text('crm_content_hash'),
    /** The merge tokens found in the body, for the editor to offer as fields. */
    crmMergeFields: jsonb('crm_merge_fields'),
    /**
     * The exact HTML that produced this template's PDF.
     *
     * Kept so a later change can re-render it — to place fields automatically,
     * say — without needing Fireberry to still hold that version.
     */
    crmSourceHtmlKey: text('crm_source_html_key'),
  },
  (t) => [
    index('templates_org_idx').on(t.organizationId),
    uniqueIndex('templates_crm_version_unique')
      .on(t.organizationId, t.crmTemplateId, t.crmContentHash)
      .where(sql`${t.crmTemplateId} is not null`),
  ],
)

/**
 * A named, hand-picked list of companies — a campaign, a season, a project.
 *
 * Deliberately not a saved search. "ספקי פסח" is a decision someone made about
 * which suppliers belong, and a query that re-derives it every time would
 * quietly change the list under them between one send and the next.
 */
export const groups = pgTable(
  'groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    description: text('description'),
    /**
     * 'supplier' | 'customer'. Suppliers and customers are organised
     * separately: a group is a shortlist you send an agreement to, and the
     * agreement you send a supplier is not the one you send a customer.
     *
     * Nullable for the groups that existed before the split, which stay mixed
     * and appear under both.
     */
    kind: text('kind'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    /** Soft: batches and agreements keep pointing at the group they came from. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * Archived: off the main screen, nothing else. The project, its suppliers,
     * leads and agreements all stay exactly as they are, and one click brings
     * it back. Never a deletion.
     */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /**
     * Projects (the UX name for a group since Simple V1) can open a public
     * joining form. The slug is the public address — random, not guessable
     * from the name, because the form must be shareable without exposing
     * anything else about the organization.
     */
    landingEnabled: boolean('landing_enabled').default(false).notNull(),
    landingSlug: text('landing_slug'),
    /** Title, description, success message and the form's field list. */
    landingConfig: jsonb('landing_config'),
    /** Extra addresses this project notifies about new leads, beyond the org's. */
    notifyEmails: jsonb('notify_emails'),
    /**
     * Which events the project's addresses hear about, and how the signer's
     * own confirmation is sent, as
     * `{ events: Record<string, boolean>, signerCopy: {...} }`. Missing
     * keys mean the defaults: everything on.
     */
    notificationConfig: jsonb('notification_config'),
    /**
     * Which kind of campaign this is (the UI word for a group): 'public' has
     * a page/form, traffic, registrations; 'signature' starts from people
     * we already have. Both may hold distributions. Additive: existing rows
     * default to 'signature' and were classified once by what they used.
     */
    campaignKind: text('campaign_kind').default('signature').notNull(),
    /** What the campaign is for: 'inquiries' (collect and handle) or 'signing' (get documents signed). */
    goal: text('goal'),
    /** How people enter: 'audience' | 'form' | 'embed' | 'api' | 'custom'. */
    entryMethod: text('entry_method'),
    /** Where registrants are saved: 'xtra_sign' (default, local only) | 'crm' (link to a synced CRM company by tax id). */
    registrationTarget: text('registration_target'),
    /** 'active' | 'paused' | 'ended' — set by hand; the end date is a separate, optional close. */
    status: text('status').default('active').notNull(),
    /** What the public page says once registrations are closed. */
    endedMessage: text('ended_message'),
    /** After the campaign ends, may someone who already registered still finish signing? */
    allowCompletionAfterEnd: boolean('allow_completion_after_end').default(true).notNull(),
    /** Which follow-up tasks a signature creates, e.g. { afterSign: ['site_product'] }. */
    followUpConfig: jsonb('follow_up_config'),
    /**
     * Set on internal contexts that are not campaigns anyone created — 'direct_signing'
     * holds the one-off documents sent from the home page, so they get the same
     * invitation, tracking and reports without showing up in the campaigns list.
     */
    systemKey: text('system_key'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    /** A public campaign past its end date closes registrations unless told otherwise. */
    registrationsAfterEnd: boolean('registrations_after_end').default(false).notNull(),
    /** One signing-link lifetime for everything the campaign sends. */
    linkTtlDays: integer('link_ttl_days').default(30).notNull(),
    ownerUserId: uuid('owner_user_id').references(() => users.id),
    /** The agreement a signature campaign sends unless a send says otherwise. */
    defaultTemplateId: uuid('default_template_id'),
    /** Campaign-level message templates over the system defaults; missing keys = default. */
    messageOverrides: jsonb('message_overrides'),
  },
  (t) => [
    index('groups_org_idx').on(t.organizationId),
    uniqueIndex('groups_landing_slug_unique')
      .on(t.landingSlug)
      .where(sql`${t.landingSlug} is not null`),
  ],
)

/**
 * A submission from a project's public joining form.
 *
 * Deliberately not a company: whoever filled the form is unvetted, and the
 * suppliers list must stay a list someone decided on. A lead becomes a
 * supplier only when a person approves it — that is the whole point of the
 * table existing separately.
 */
export const projectLeads = pgTable(
  'project_leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
    /** new | approved | rejected — or, for self-service registrations, pending | converted | failed */
    status: text('status').default('new').notNull(),
    /** What was submitted, exactly as submitted: name, taxId, contact… */
    data: jsonb('data').notNull(),
    /** The supplier created on approval, so the lead always leads somewhere. */
    companyId: uuid('company_id').references(() => companies.id),
    /** Which door the submission came through: 'landing' | 'embed' | 'api'. */
    source: text('source').default('landing').notNull(),
    ip: text('ip'),
    /**
     * The form's fields as they were at the moment of submission. The form
     * changes; the lead must stay readable as it was asked, forever.
     */
    formSnapshot: jsonb('form_snapshot'),
    /** The page an embedded form sat on. Display only, capped, never trusted. */
    referrer: text('referrer'),
    /**
     * A caller-supplied key so an API integration can retry a submission
     * without minting a second lead. Unique per project when present.
     */
    idempotencyKey: text('idempotency_key'),
    /**
     * Campaign attribution, kept apart from `data` so it never shows up as a
     * form answer: UTM fields, the landing URL, the form version. Whitelisted
     * and capped on write — never raw query strings.
     */
    meta: jsonb('meta'),
    /**
     * The agreement a self-service registration turned into (ADR 0001). Null
     * for a regular lead, which waits for a person and never has one.
     */
    agreementId: uuid('agreement_id'),
    /** 'supplier' | 'customer' — which kind of business this row is for, when the campaign takes both. */
    kind: text('kind'),
    /** Normalised contact details (E.164 / lower-cased) for matching an invitation to the registration it turns into. */
    phone: text('phone'),
    email: text('email'),
    /** Personal invitations: who sent it and through which channel ('sms' | 'email' | 'whatsapp'). */
    invitedBy: uuid('invited_by'),
    inviteChannel: text('invite_channel'),
    /** Staff follow-up: who handles it, when to call back, how the last call went, a private note. */
    assigneeUserId: uuid('assignee_user_id'),
    followUpAt: timestamp('follow_up_at', { withTimezone: true }),
    callOutcome: text('call_outcome'),
    internalNote: text('internal_note'),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
  },
  (t) => [
    index('project_leads_group_idx').on(t.groupId, t.status, t.createdAt),
    index('project_leads_phone_idx').on(t.groupId, t.phone),
    index('project_leads_email_idx').on(t.groupId, t.email),
    index('project_leads_assignee_idx').on(t.organizationId, t.assigneeUserId),
    uniqueIndex('project_leads_idempotency_unique')
      .on(t.groupId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
  ],
)

/**
 * A project's public addresses: the current one and every one it ever had.
 *
 * The address is a marketing choice that changes; the project id and the
 * form id never do. A row that is no longer current is an alias: it keeps
 * answering, by redirecting straight to whatever is current now, so a link
 * printed on a flyer last month still works. Slugs are unique across the
 * whole system — the path is global — and a retired slug is never handed to
 * another project.
 */
export const projectPublicSlugs = pgTable(
  'project_public_slugs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
    slug: text('slug').notNull(),
    isCurrent: boolean('is_current').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    /** When this stopped being the current address. */
    replacedAt: timestamp('replaced_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('project_public_slugs_slug_unique').on(t.slug),
    uniqueIndex('project_public_slugs_current_unique')
      .on(t.groupId)
      .where(sql`${t.isCurrent} = true`),
    index('project_public_slugs_group_idx').on(t.groupId),
  ],
)

/**
 * What happened on a project's campaign pages, one row per event.
 *
 * First-party and deliberately small: a page view, a click on the join
 * button, a form begun, a signature begun, a thank-you page seen, a signed
 * copy downloaded. Each carries an opaque visit id the browser minted for
 * itself — no fingerprint, no IP kept — plus the address it arrived at and
 * the campaign tags it came with, so "where did they come from" can be
 * answered without a third-party tracker. Registrations and signatures are
 * counted from their own tables, never from here; an event is a trace of
 * behaviour, not a ledger.
 */
export const campaignEvents = pgTable(
  'campaign_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
    type: text('type').notNull(),
    /** Opaque per-browser id, minted client-side. */
    visitId: text('visit_id').notNull(),
    requestedSlug: text('requested_slug'),
    canonicalSlug: text('canonical_slug'),
    path: text('path'),
    /** utm_source / utm_medium / utm_campaign / utm_content / utm_term, capped. */
    utm: jsonb('utm'),
    /** The referring host, not the full URL. */
    referrer: text('referrer'),
    registrationId: uuid('registration_id'),
    /** The personal invitation whose link brought this visit, when there was one. */
    invitationId: uuid('invitation_id'),
    agreementId: uuid('agreement_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('campaign_events_group_type_time_idx').on(t.groupId, t.type, t.createdAt),
    index('campaign_events_group_visit_idx').on(t.groupId, t.visitId),
    index('campaign_events_registration_idx').on(t.registrationId),
    index('campaign_events_agreement_idx').on(t.agreementId),
  ],
)

/**
 * System-wide settings an admin changes from the product, never from a
 * deploy: one row per key, the whole value replaced at once. Secrets inside
 * a value are stored encrypted (see server/security/secrets.ts) and are
 * never read back to a screen.
 */
export const systemSettings = pgTable('system_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
})

/**
 * What was actually sent, as it was sent: subject, body, the variables it
 * was rendered with, to whom, through which channel and for which event.
 * A template edited tomorrow does not change yesterday's message.
 */
export const messageSends = pgTable(
  'message_sends',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id'),
    distributionId: uuid('distribution_id'),
    agreementId: uuid('agreement_id'),
    channel: text('channel').notNull(),
    /** invitation | reminder | signed_confirmation | registration_completed | distribution | test */
    event: text('event').notNull(),
    recipient: text('recipient').notNull(),
    subject: text('subject'),
    body: text('body').notNull(),
    variables: jsonb('variables'),
    providerMessageId: text('provider_message_id'),
    isTest: boolean('is_test').default(false).notNull(),
    ok: boolean('ok').default(true).notNull(),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
    /** The invitation / registration row this message was for, and the staff member who sent it. */
    leadId: uuid('lead_id'),
    sentBy: uuid('sent_by'),
    /** WhatsApp goes through the rep's own phone: 'sent' | 'not_sent' as the rep reported it, by whom and when. */
    manualState: text('manual_state'),
    manualBy: uuid('manual_by'),
    manualAt: timestamp('manual_at', { withTimezone: true }),
    /** A retry points at the send it repeats; a failure a person handled by hand is resolved, with a note. */
    retryOf: uuid('retry_of'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by'),
    resolvedNote: text('resolved_note'),
    /** The client's key for one attempt: the same key never sends twice. Unique per organisation. */
    attemptKey: text('attempt_key'),
  },
  (t) => [
    index('message_sends_group_idx').on(t.groupId, t.sentAt),
    index('message_sends_distribution_idx').on(t.distributionId),
    index('message_sends_agreement_idx').on(t.agreementId),
    // One reservation in flight per person, channel and message (partial: rows still marked reserved).
    uniqueIndex('message_sends_reservation_unique').on(t.leadId, t.channel, t.event).where(sql`${t.error} = 'reserved' and ${t.leadId} is not null`),
  ],
)

/**
 * A distribution: one send of one message to a chosen audience. A campaign
 * may have many, or none — the campaign is the thing being run, the
 * distribution is one push of it out the door.
 */
export const distributions = pgTable(
  'distributions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
    name: text('name').notNull(),
    /** draft | sending | sent | failed */
    status: text('status').default('draft').notNull(),
    /** ('sms' | 'email')[] */
    channels: jsonb('channels').notNull(),
    /** campaign_link | url */
    contentKind: text('content_kind').default('campaign_link').notNull(),
    contentUrl: text('content_url'),
    /** { sms?: string; email?: { subject, body, cta } } */
    message: jsonb('message'),
    /** What was chosen, kept so a report can say who this went to. */
    audience: jsonb('audience'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    stats: jsonb('stats'),
  },
  (t) => [index('distributions_group_idx').on(t.groupId, t.createdAt)],
)

/** One row per person a distribution went to, with what happened per channel. */
export const distributionRecipients = pgTable(
  'distribution_recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    distributionId: uuid('distribution_id')
      .notNull()
      .references(() => distributions.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id').references(() => companies.id),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    /** pending | sent | failed | skipped */
    status: text('status').default('pending').notNull(),
    /** { sms?: { ok, id, error }, email?: { ok, id, error } } */
    results: jsonb('results'),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [
    index('distribution_recipients_distribution_idx').on(t.distributionId),
    index('distribution_recipients_phone_idx').on(t.phone, t.sentAt),
    index('distribution_recipients_email_idx').on(t.email, t.sentAt),
  ],
)

/** Membership. A company may belong to any number of groups. */
export const companyGroups = pgTable(
  'company_groups',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.companyId] }),
    index('company_groups_company_idx').on(t.companyId),
  ],
)

/**
 * One press of "send to the group".
 *
 * Kept because membership changes: a company can leave "משרד התיירות 2026"
 * next month, and the question "which agreements went out in that campaign"
 * must still have an answer. It is also what makes a retry safe — the batch
 * plus the company is the idempotency key, so re-running a failed send cannot
 * produce a second agreement for a company that already got one.
 */
export const bulkBatches = pgTable(
  'bulk_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id').references(() => groups.id),
    templateId: uuid('template_id').references(() => templates.id),
    /** The group's name when the batch ran, so history reads correctly after a rename. */
    groupName: text('group_name'),
    templateName: text('template_name'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    totalRequested: integer('total_requested').notNull().default(0),
  },
  (t) => [index('bulk_batches_org_idx').on(t.organizationId, t.createdAt)],
)

/** One company's place in a batch: what happened, and what came of it. */
export const bulkBatchItems = pgTable(
  'bulk_batch_items',
  {
    batchId: uuid('batch_id')
      .notNull()
      .references(() => bulkBatches.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    agreementId: uuid('agreement_id'),
    /** pending | sent | failed | skipped */
    status: text('status').notNull().default('pending'),
    error: text('error'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // The idempotency key: one row per company per batch, so a retry updates
    // rather than duplicating.
    primaryKey({ columns: [t.batchId, t.companyId] }),
    index('bulk_batch_items_agreement_idx').on(t.agreementId),
  ],
)

/**
 * Things that happened which someone should know about.
 *
 * Organization-wide rather than per-user: a small team all needs to see that a
 * document came back signed, and routing each event to one owner would hide it
 * from whoever is actually at the desk. Every row points at the document it is
 * about, so an unread badge always leads somewhere.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** signed | declined | expired | send_failed | crm_failed | new_lead */
    type: text('type').notNull(),
    agreementId: uuid('agreement_id'),
    /** Where clicking the notification goes when it is not about an agreement. */
    link: text('link'),
    /** Rendered when written, so a later rename does not rewrite history. */
    title: text('title').notNull(),
    body: text('body'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('notifications_org_idx').on(t.organizationId, t.createdAt),
    /**
     * One notification per event per document. A reminder job or a retried
     * write-back must not turn into a second copy of the same news.
     */
    uniqueIndex('notifications_event_unique')
      .on(t.organizationId, t.type, t.agreementId)
      .where(sql`${t.agreementId} is not null`),
  ],
)

export const agreements = pgTable(
  'agreements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    templateId: uuid('template_id').references(() => templates.id),
    /** The supplier/customer this agreement is filed under, if any. */
    companyId: uuid('company_id').references(() => companies.id),
    /** The Fireberry file id this document was imported from, if any. Dedup key. */
    crmDocumentId: text('crm_document_id'),
    /**
     * How the document came to exist: 'uploaded' | 'composed' | 'xtra_template'
     * | 'crm_document'. Null on rows from before this column — display derives
     * those best-effort and never guesses in writes.
     */
    sourceKind: text('source_kind'),
    /** Flow 4: the CRM business record this document was made from (a quote, an order). */
    crmObjectType: integer('crm_object_type'),
    crmRecordId: text('crm_record_id'),
    /** The values used at creation, frozen. A later CRM edit never reaches a sent document. */
    mergeSnapshot: jsonb('merge_snapshot'),
    /** done | failed | null — pushing the signed PDF back to the source record. */
    crmWritebackState: text('crm_writeback_state'),
    crmWritebackAt: timestamp('crm_writeback_at', { withTimezone: true }),
    crmWritebackError: text('crm_writeback_error'),
    /**
     * The canvas document this agreement was designed from.
     *
     * Kept alongside the rendered PDF rather than instead of it: the PDF is
     * what was signed and must never change, while this is what the editor and
     * XTRA AI reopen to make the next version. Null for documents that arrived
     * as a PDF or came from the older composer, which stay readable exactly as
     * they are.
     */
    canvasDocument: jsonb('canvas_document'),
    title: text('title').notNull(),
    status: agreementStatus('status').default('draft').notNull(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    currentVersionId: uuid('current_version_id'),
    /** Set when a "edit and resend" produced this as a successor. */
    supersedesId: uuid('supersedes_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /**
     * Hidden from the active lists; everything about it — versions, signed
     * file, signatures, audit — stays. A signed agreement is never deleted
     * through the product; archiving is how it leaves the way.
     */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /**
     * Protected removal by an admin: the record leaves every screen but the
     * row, its signed file and its audit trail remain, and the action itself
     * is in the admin audit.
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (t) => [
    index('agreements_org_status_idx').on(t.organizationId, t.status),
    index('agreements_owner_idx').on(t.ownerId),
    index('agreements_company_idx').on(t.companyId),
    uniqueIndex('agreements_crm_document_unique')
      .on(t.organizationId, t.crmDocumentId)
      .where(sql`${t.crmDocumentId} is not null`),
  ],
)

/**
 * An immutable snapshot of what was actually sent. A signed version is never
 * mutated — "edit and resend" writes a new row, so V1 stays byte-identical to
 * what the signer saw.
 */
export const agreementVersions = pgTable(
  'agreement_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => agreements.id),
    versionNumber: integer('version_number').notNull(),
    /** Storage keys, never URLs — URLs are minted short-lived on demand. */
    sourceFileKey: text('source_file_key'),
    renderedFileKey: text('rendered_file_key'),
    signedFileKey: text('signed_file_key'),
    /** SHA-256 of the rendered PDF as sent. */
    renderedHash: text('rendered_hash'),
    /** SHA-256 of the final signed PDF. */
    signedHash: text('signed_hash'),
    pageCount: integer('page_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('versions_agreement_number_unique').on(t.agreementId, t.versionNumber)],
)

/**
 * The real geometry of one page.
 *
 * Pages in one document are not all the same size and are not necessarily A4:
 * an appendix can be Letter, a plan can be landscape. Field positions are
 * fractions of THIS page, so these numbers are what turn a fraction back into
 * a point on the page when the signed PDF is produced.
 */
export const documentPages = pgTable(
  'document_pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agreementVersionId: uuid('agreement_version_id')
      .notNull()
      .references(() => agreementVersions.id),
    pageNumber: integer('page_number').notNull(),
    /**
     * The page's own size in PDF points — never assumed, always measured.
     *
     * This is the whole record now. There used to be a rendered image size in
     * pixels alongside it, from when pages were rasterised server-side; the
     * browser draws the PDF itself, so the aspect ratio it needs comes from
     * these two numbers and nothing has to agree with a stored image.
     */
    widthPt: doublePrecision('width_pt').notNull(),
    heightPt: doublePrecision('height_pt').notNull(),
  },
  (t) => [uniqueIndex('document_pages_version_number_unique').on(t.agreementVersionId, t.pageNumber)],
)

export const recipients = pgTable(
  'recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => agreements.id),
    name: text('name').notNull(),
    company: text('company'),
    /** E.164. Normalised on write so rate limits key on one spelling. */
    phone: text('phone'),
    email: text('email'),
    /** How this recipient proved who they are. 'none' until verified. */
    verifiedVia: text('verified_via'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    viewedAt: timestamp('viewed_at', { withTimezone: true }),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    declinedAt: timestamp('declined_at', { withTimezone: true }),
  },
  (t) => [index('recipients_agreement_idx').on(t.agreementId)],
)

/**
 * The signing link.
 *
 * NOT one-time-use: a signer may close the browser and reopen the same link for
 * as long as the request is live. Only the OTP is single-use. The token stays
 * valid until expiry, revocation, or the agreement leaving an open status.
 *
 * Only the hash is stored. A leaked database dump must not be a set of working
 * signing links.
 */
export const signingTokens = pgTable(
  'signing_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => recipients.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('signing_tokens_hash_unique').on(t.tokenHash)],
)

/**
 * Issued after a successful OTP so a refresh or a reopened tab does not
 * re-challenge the signer. Server-side; the browser only holds an opaque
 * HttpOnly cookie.
 */
export const signingSessions = pgTable(
  'signing_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => recipients.id),
    signingTokenId: uuid('signing_token_id')
      .notNull()
      .references(() => signingTokens.id),
    sessionHash: text('session_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('signing_sessions_hash_unique').on(t.sessionHash)],
)

/**
 * OTP challenge. Codes are hashed, single-use, and bound to one recipient —
 * never global to a phone number, so one signer's attempts cannot lock out
 * another's.
 */
export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => recipients.id),
    codeHash: text('code_hash').notNull(),
    destination: text('destination').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    resendCount: integer('resend_count').default(0).notNull(),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('otp_recipient_idx').on(t.recipientId)],
)

export const fields = pgTable(
  'fields',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agreementVersionId: uuid('agreement_version_id')
      .notNull()
      .references(() => agreementVersions.id),
    type: fieldType('type').notNull(),
    /** Shown to the user. The internal `{{key}}` is derived, never typed. */
    label: text('label').notNull(),
    variableKey: text('variable_key'),
    ownedBy: fieldOwner('owned_by').notNull(),
    required: boolean('required').default(true).notNull(),
    page: integer('page').default(1).notNull(),
    /**
     * Position and size as FRACTIONS of the page, 0..1, with the origin at the
     * page's top-left.
     *
     * Never pixels and never points: a pixel value is tied to the width the
     * editor happened to render at, so the same field would land somewhere else
     * on a phone, on a landscape page, or on Letter. A fraction multiplied by
     * this page's own measured size is the same physical spot everywhere.
     */
    x: doublePrecision('x').notNull(),
    y: doublePrecision('y').notNull(),
    width: doublePrecision('width').notNull(),
    height: doublePrecision('height').notNull(),
    options: jsonb('options'),
    value: text('value'),
    /** Hint text for a field the signer fills — a title separate from the value. */
    placeholder: text('placeholder'),
    /** Filled by the system at signing time (a date field stamped with the signing date). */
    autoFill: boolean('auto_fill').default(false).notNull(),
    /**
     * Where a sender-filled field takes its value from, for a template sent to
     * many companies at once: 'company.name', 'company.tax_id' and so on.
     *
     * Null means someone types it. This is what makes a bulk send produce a
     * different document per company rather than the same PDF forty times.
     */
    autoSource: text('auto_source'),
    filledAt: timestamp('filled_at', { withTimezone: true }),
  },
  (t) => [index('fields_version_idx').on(t.agreementVersionId)],
)

export const signatures = pgTable('signatures', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipientId: uuid('recipient_id')
    .notNull()
    .references(() => recipients.id),
  agreementVersionId: uuid('agreement_version_id')
    .notNull()
    .references(() => agreementVersions.id),
  fieldId: uuid('field_id').references(() => fields.id),
  /** Storage key for the signature image. Never a data URL in the row. */
  imageKey: text('image_key').notNull(),
  method: text('method').notNull(),
  consentText: text('consent_text').notNull(),
  signedAt: timestamp('signed_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Email/SMS only. WhatsApp is a share, so it never produces a Delivery. */
export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => agreements.id),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => recipients.id),
    channel: deliveryChannel('channel').notNull(),
    provider: text('provider').notNull(),
    /** InforU RequestId. */
    providerMessageId: text('provider_message_id'),
    status: deliveryStatus('status').default('queued').notNull(),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('deliveries_agreement_idx').on(t.agreementId)],
)

/**
 * Append-only. Nothing in the application updates or deletes a row here.
 * Metadata is deliberately narrow: never an OTP, a token, or a signature image.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agreementId: uuid('agreement_id')
      .notNull()
      .references(() => agreements.id),
    recipientId: uuid('recipient_id').references(() => recipients.id),
    type: text('type').notNull(),
    actor: text('actor').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('audit_agreement_idx').on(t.agreementId, t.createdAt)],
)


/**
 * XTRA AI conversations.
 *
 * Kept per user rather than per organization: a colleague's half-finished
 * instruction to send eighty agreements is not something to hand to someone
 * else, even inside the same company.
 */
export const aiConversations = pgTable(
  'ai_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** Taken from the first thing asked, and renameable. */
    title: text('title').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('ai_conversations_user_idx').on(t.userId, t.updatedAt)],
)

export const aiMessages = pgTable(
  'ai_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => aiConversations.id),
    /** 'user' | 'assistant'. Tool traffic lives in ai_actions, not here. */
    role: text('role').notNull(),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('ai_messages_conversation_idx').on(t.conversationId, t.createdAt)],
)

/**
 * Every tool the assistant ran, and what came of it.
 *
 * This is the audit trail for work done through the assistant, and the record
 * a confirmation is checked against: an approval names one action id and one
 * payload hash, so saying "yes" cannot authorise a different send than the one
 * that was shown.
 */
export const aiActions = pgTable(
  'ai_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => aiConversations.id),
    messageId: uuid('message_id').references(() => aiMessages.id),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** The person the assistant acted for. They own the consequences. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    toolName: text('tool_name').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    /** Human-readable, and free of anything secret. */
    inputSummary: text('input_summary'),
    resultSummary: text('result_summary'),
    /** 'pending' | 'ok' | 'failed' | 'rejected' */
    status: text('status').notNull().default('pending'),
    /** 'not_required' | 'awaiting' | 'approved' | 'declined' | 'expired' */
    approvalStatus: text('approval_status').notNull().default('not_required'),
    /**
     * SHA-256 of the exact arguments shown to the user. An approval that does
     * not match this hash is refused, so a stale "yes" cannot be replayed
     * against different arguments.
     */
    payloadHash: text('payload_hash'),
    payload: jsonb('payload'),
    approvalExpiresAt: timestamp('approval_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('ai_actions_conversation_idx').on(t.conversationId, t.createdAt),
    index('ai_actions_org_idx').on(t.organizationId, t.createdAt),
  ],
)

/**
 * Tags: a light, organisation-level label a person puts on a supplier, a
 * customer or a campaign row. Campaign tags (kind 'campaign') never touch
 * the company card; company tags never sync to the CRM.
 */
export const tags = pgTable(
  'tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** 'company' | 'campaign' */
    kind: text('kind').default('company').notNull(),
    name: text('name').notNull(),
    /** Trimmed, lower-cased, single-spaced — so "ספק  מועדף" and "ספק מועדף" are one tag. */
    nameKey: text('name_key').notNull(),
    color: text('color'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('tags_org_kind_name_unique').on(t.organizationId, t.kind, t.nameKey)],
)

export const companyTags = pgTable(
  'company_tags',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ name: 'company_tags_pk', columns: [t.companyId, t.tagId] }), index('company_tags_tag_idx').on(t.tagId)],
)

export const leadTags = pgTable(
  'lead_tags',
  {
    leadId: uuid('lead_id')
      .notNull()
      .references(() => projectLeads.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ name: 'lead_tags_pk', columns: [t.leadId, t.tagId] }), index('lead_tags_tag_idx').on(t.tagId)],
)

/**
 * A follow-up task that a campaign creates by itself after a signature — the
 * campaign lists the ones it wants ("הקמת מוצר באתר", "שליחת נראות לספק"),
 * and one row appears per registration and kind. `kind` is the campaign's own
 * stable key for that task; `title` is what it was called when the row was
 * made, kept in step when the campaign renames it. Not a task system: a
 * status, a person, a date, a note and a link.
 */
export const followUpTasks = pgTable(
  'follow_up_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    groupId: uuid('group_id'),
    leadId: uuid('lead_id').references(() => projectLeads.id, { onDelete: 'cascade' }),
    agreementId: uuid('agreement_id'),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'set null' }),
    /** 'site_product' today; the config on the campaign says which kinds it creates. */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    /** pending | in_progress | done | not_needed */
    status: text('status').default('pending').notNull(),
    assigneeUserId: uuid('assignee_user_id'),
    dueAt: timestamp('due_at', { withTimezone: true }),
    note: text('note'),
    link: text('link'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedBy: uuid('completed_by'),
  },
  (t) => [
    uniqueIndex('follow_up_tasks_lead_kind_unique').on(t.leadId, t.kind).where(sql`${t.leadId} is not null`),
    index('follow_up_tasks_group_status_idx').on(t.groupId, t.status),
    index('follow_up_tasks_company_idx').on(t.companyId),
  ],
)

/**
 * People who asked not to be contacted, per channel ('sms' | 'email' | 'any').
 * Honoured by every send that goes through the dispatcher; an admin may send
 * an explicitly requested operational message anyway, and that is audited.
 */
export const contactSuppressions = pgTable(
  'contact_suppressions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    channel: text('channel').default('any').notNull(),
    /** Normalised: E.164 for phones, lower-cased for email. */
    address: text('address').notNull(),
    reason: text('reason'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('contact_suppressions_unique').on(t.organizationId, t.channel, t.address)],
)

/**
 * A saved report: a name over a report-builder definition (entity, clauses,
 * columns, sort). Personal by default; shared reports are the team's
 * morning list. The definition never carries permissions — the engine
 * applies the organisation and data-source rules on every run.
 */
export const savedReports = pgTable(
  'saved_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    ownerUserId: uuid('owner_user_id').notNull(),
    name: text('name').notNull(),
    entity: text('entity').notNull(),
    definition: jsonb('definition').notNull(),
    shared: boolean('shared').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('saved_reports_org_idx').on(t.organizationId, t.updatedAt)],
)

/**
 * An operations form: the personal form the operations team sends a customer
 * after a deal closes, to collect what the order needs. One per customer and
 * order. It rides on a `project_leads` row in the hidden 'ops_forms' context,
 * which is what carries its addresses and its sends.
 *
 * There is no status column: the state is read off the timestamps
 * (see `opsFormState` in src/lib/ops-form.ts), so it cannot disagree with them.
 */
export const opsForms = pgTable(
  'ops_forms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => projectLeads.id),
    /**
     * The secret in the customer's link. Kept readable, like an invitation's
     * personal link: a reminder has to send the same link again. What it opens
     * is a form to fill — it can never download a file back.
     */
    token: text('token').notNull(),
    /** Filled by staff = shown to the customer locked; null = the customer is asked. */
    customerName: text('customer_name'),
    orderNumber: text('order_number'),
    contactName: text('contact_name'),
    /** This form's own copy of the questions, so later edits to the defaults do not reach it. */
    questions: jsonb('questions').notNull(),
    answers: jsonb('answers').default({}).notNull(),
    autoReminders: boolean('auto_reminders').default(true).notNull(),
    internalNote: text('internal_note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    firstOpenedAt: timestamp('first_opened_at', { withTimezone: true }),
    lastOpenedAt: timestamp('last_opened_at', { withTimezone: true }),
    openCount: integer('open_count').default(0).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    lastCustomerEditAt: timestamp('last_customer_edit_at', { withTimezone: true }),
    editNotifiedAt: timestamp('edit_notified_at', { withTimezone: true }),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    handledBy: uuid('handled_by'),
    /** The team's stages after the customer is done, oldest first: [{ stageId, label, at, by }]. The last is the current one; stageId null = back to "הושלם". */
    stageHistory: jsonb('stage_history').default([]).notNull(),
    /** The CRM record this form was sent from (a Fireberry quote's id); null when sent from our own screen. */
    externalRef: text('external_ref'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ops_forms_token_unique').on(t.token),
    index('ops_forms_org_idx').on(t.organizationId, t.createdAt),
    index('ops_forms_lead_idx').on(t.leadId),
    index('ops_forms_external_ref_idx').on(t.organizationId, t.externalRef),
  ],
)

/** A file a customer attached to an operations form. Removal is soft. */
export const opsFormFiles = pgTable(
  'ops_form_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id),
    storageKey: text('storage_key').notNull(),
    fileName: text('file_name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    contentType: text('content_type').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
  },
  (t) => [index('ops_form_files_form_idx').on(t.formId), uniqueIndex('ops_form_files_key_unique').on(t.storageKey)],
)

/**
 * The agreement engine. A contract form is an agreement defined as data
 * (steps, fields, items table, printed text — see src/lib/contracts); its
 * public link is `/c/{slug}`. Editing a form bumps its version; a signed
 * contract keeps its own copy of the definition it was signed on.
 */
export const contractForms = pgTable(
  'contract_forms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** The public link's secret part. Shared freely with agents; it opens an empty form. */
    slug: text('slug').notNull(),
    /** What staff call it ("הסכם ספקים"); the definition carries the title signers see. */
    name: text('name').notNull(),
    /** Which built-in definition it was seeded from ('supplier'), or null for one built by hand. */
    seedKey: text('seed_key'),
    definition: jsonb('definition').notNull(),
    version: integer('version').default(1).notNull(),
    /** Edits made in the editor and not published yet. The live form keeps reading `definition`. */
    draft: jsonb('draft'),
    /** Null until its first publish: the public link of an agreement still being built does not open. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** Published from the editor at least once: a built-in agreement is then the team's own, and code updates leave it alone. */
    editedAt: timestamp('edited_at', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('contract_forms_slug_unique').on(t.slug), index('contract_forms_org_idx').on(t.organizationId)],
)

/** The people who collect signatures in the field. Not users: they never sign in. */
export const contractAgents = pgTable(
  'contract_agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    email: text('email'),
    mobile: text('mobile'),
    /** The agent's Fireberry user, the owner of a supplier created from their agreements. */
    crmUserId: text('crm_user_id'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('contract_agents_org_idx').on(t.organizationId)],
)

/** One signed agreement: what was filled, on which definition, and the PDF that came out. */
export const contracts = pgTable(
  'contracts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => contractForms.id),
    formVersion: integer('form_version').notNull(),
    /** The definition as it was at signing, so the record reads the same after the form changes. */
    definition: jsonb('definition').notNull(),
    values: jsonb('values').notNull(),
    items: jsonb('items').default([]).notNull(),
    agentId: uuid('agent_id').references(() => contractAgents.id),
    /** The secret behind the signer's "your signed agreement" link and the done screen's buttons. */
    accessToken: text('access_token').notNull(),
    // Copied out of values by role, for the list and for search.
    businessName: text('business_name'),
    taxId: text('tax_id'),
    signerName: text('signer_name'),
    email: text('email'),
    mobile: text('mobile'),
    signatureKey: text('signature_key').notNull(),
    pdfKey: text('pdf_key').notNull(),
    pdfSha256: text('pdf_sha256').notNull(),
    signedAt: timestamp('signed_at', { withTimezone: true }).notNull(),
    signerIp: text('signer_ip'),
    signerUserAgent: text('signer_user_agent'),
    crmSupplierId: text('crm_supplier_id'),
    crmQuoteId: text('crm_quote_id'),
    crmSavedAt: timestamp('crm_saved_at', { withTimezone: true }),
    /** Hash of the key the signing device gets back: it, not the signer's link, unlocks the done screen's buttons. */
    agentKeyHash: text('agent_key_hash'),
    /** Sends made from the signing device, which has no login behind it: counted here so the cap is one atomic update. */
    deviceResends: integer('device_resends').default(0).notNull(),
    deviceOfficeSends: integer('device_office_sends').default(0).notNull(),
    /** What was sent about this agreement, oldest first: [{ to, channel, kind, ok, at }]. */
    messages: jsonb('messages').default([]).notNull(),
    /** How far the CRM save got, so a retry resumes instead of duplicating: { supplierId, quoteId, items, quoteFile, supplierFile, createdSupplier }. */
    crmState: jsonb('crm_state').default({}).notNull(),
    crmError: text('crm_error'),
    /** Signed through a private link: the invite it came from, and the staff member who sent it. */
    inviteId: uuid('invite_id'),
    sentBy: uuid('sent_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('contracts_access_token_unique').on(t.accessToken),
    index('contracts_org_idx').on(t.organizationId, t.signedAt),
    index('contracts_form_idx').on(t.formId),
    index('contracts_tax_id_idx').on(t.organizationId, t.taxId),
  ],
)

/**
 * A private link to sign an agreement, sent from a CRM card: the supplier's
 * details come filled in from the card, the items and terms are set by the
 * staff member, and the signer may change only the definition's editable steps.
 */
export const contractInvites = pgTable(
  'contract_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => contractForms.id),
    formVersion: integer('form_version').notNull(),
    definition: jsonb('definition').notNull(),
    values: jsonb('values').notNull(),
    items: jsonb('items').default([]).notNull(),
    token: text('token').notNull(),
    /** The CRM card it was sent from; the signed agreement updates this card. */
    crmSupplierId: text('crm_supplier_id').notNull(),
    businessName: text('business_name'),
    email: text('email'),
    mobile: text('mobile'),
    sentBy: uuid('sent_by').references(() => users.id),
    /** What was sent about this link: [{ to, channel, kind, ok, at }]. */
    messages: jsonb('messages').default([]).notNull(),
    reminderCount: integer('reminder_count').default(0).notNull(),
    lastRemindedAt: timestamp('last_reminded_at', { withTimezone: true }),
    contractId: uuid('contract_id').references(() => contracts.id),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('contract_invites_token_unique').on(t.token), index('contract_invites_supplier_idx').on(t.organizationId, t.crmSupplierId)],
)
