-- Operations forms: a personal form sent to a customer after a deal closes, its uploaded files, and the organisation's default questions and recipients. Additive only.
CREATE TABLE IF NOT EXISTS "ops_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"token" text NOT NULL,
	"customer_name" text,
	"order_number" text,
	"contact_name" text,
	"questions" jsonb NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"auto_reminders" boolean DEFAULT true NOT NULL,
	"internal_note" text,
	"created_by" uuid NOT NULL,
	"first_opened_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"open_count" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"last_customer_edit_at" timestamp with time zone,
	"edit_notified_at" timestamp with time zone,
	"handled_at" timestamp with time zone,
	"handled_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_forms_token_unique" ON "ops_forms" ("token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_forms_org_idx" ON "ops_forms" ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_forms_lead_idx" ON "ops_forms" ("lead_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_forms" ADD CONSTRAINT "ops_forms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_forms" ADD CONSTRAINT "ops_forms_lead_id_project_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "project_leads"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_forms" ADD CONSTRAINT "ops_forms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_form_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_type" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_form_files_form_idx" ON "ops_form_files" ("form_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_form_files_key_unique" ON "ops_form_files" ("storage_key");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ops_form_files" ADD CONSTRAINT "ops_form_files_form_id_ops_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "ops_forms"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "ops_form_config" jsonb;
