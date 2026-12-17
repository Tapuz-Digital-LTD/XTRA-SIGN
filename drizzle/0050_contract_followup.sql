-- The agreement engine, after signing: the office address, the agent's action key, what was sent, and how far the CRM save got. Additive only.
ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "contract_config" jsonb;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "agent_key_hash" text;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "messages" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "crm_state" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "crm_error" text;
