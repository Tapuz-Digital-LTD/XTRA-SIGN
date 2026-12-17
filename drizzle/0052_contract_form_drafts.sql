-- The agreement editor: unpublished edits, and whether an agreement is live yet. Additive only.
ALTER TABLE "contract_forms" ADD COLUMN IF NOT EXISTS "draft" jsonb;--> statement-breakpoint
ALTER TABLE "contract_forms" ADD COLUMN IF NOT EXISTS "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contract_forms" ADD COLUMN IF NOT EXISTS "edited_at" timestamp with time zone;--> statement-breakpoint
-- Every agreement that existed before the editor was already live.
UPDATE "contract_forms" SET "published_at" = "created_at" WHERE "published_at" IS NULL;
