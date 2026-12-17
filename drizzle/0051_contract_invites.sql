-- Private agreement links sent from a CRM card. Additive only.
CREATE TABLE IF NOT EXISTS "contract_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
	"form_id" uuid NOT NULL REFERENCES "contract_forms"("id"),
	"form_version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"values" jsonb NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"token" text NOT NULL,
	"crm_supplier_id" text NOT NULL,
	"business_name" text,
	"email" text,
	"mobile" text,
	"sent_by" uuid REFERENCES "users"("id"),
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reminder_count" integer DEFAULT 0 NOT NULL,
	"last_reminded_at" timestamp with time zone,
	"contract_id" uuid REFERENCES "contracts"("id"),
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contract_invites_token_unique" ON "contract_invites" ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contract_invites_supplier_idx" ON "contract_invites" ("organization_id","crm_supplier_id");--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "invite_id" uuid;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "sent_by" uuid REFERENCES "users"("id");
