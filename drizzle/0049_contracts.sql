-- The agreement engine: agreements defined as data, the agents who collect signatures, and signed agreements. Additive only.
CREATE TABLE IF NOT EXISTS "contract_forms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"seed_key" text,
	"definition" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contract_forms_slug_unique" ON "contract_forms" ("slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contract_forms_org_idx" ON "contract_forms" ("organization_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_forms" ADD CONSTRAINT "contract_forms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contract_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"mobile" text,
	"crm_user_id" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contract_agents_org_idx" ON "contract_agents" ("organization_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contract_agents" ADD CONSTRAINT "contract_agents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"form_id" uuid NOT NULL,
	"form_version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"values" jsonb NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"agent_id" uuid,
	"access_token" text NOT NULL,
	"business_name" text,
	"tax_id" text,
	"signer_name" text,
	"email" text,
	"mobile" text,
	"signature_key" text NOT NULL,
	"pdf_key" text NOT NULL,
	"pdf_sha256" text NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"signer_ip" text,
	"signer_user_agent" text,
	"crm_supplier_id" text,
	"crm_quote_id" text,
	"crm_saved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contracts_access_token_unique" ON "contracts" ("access_token");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contracts_org_idx" ON "contracts" ("organization_id","signed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contracts_form_idx" ON "contracts" ("form_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contracts_tax_id_idx" ON "contracts" ("organization_id","tax_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contracts" ADD CONSTRAINT "contracts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contracts" ADD CONSTRAINT "contracts_form_id_contract_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "contract_forms"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "contracts" ADD CONSTRAINT "contracts_agent_id_contract_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "contract_agents"("id");
EXCEPTION WHEN duplicate_object THEN null; END $$;
