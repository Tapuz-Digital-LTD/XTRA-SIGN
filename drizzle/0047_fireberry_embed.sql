-- XTRA Sign inside Fireberry: which CRM record a form belongs to, sessions that live inside the CRM's frame, and the one-time proof that opens them. Additive only.
ALTER TABLE "ops_forms" ADD COLUMN IF NOT EXISTS "external_ref" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_forms_external_ref_idx" ON "ops_forms" ("organization_id","external_ref");--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "embed_handshakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nonce_hash" text NOT NULL,
	"binding_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "embed_handshakes_nonce_unique" ON "embed_handshakes" ("nonce_hash");
