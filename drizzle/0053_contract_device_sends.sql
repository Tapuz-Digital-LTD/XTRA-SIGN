-- How many times the signing device (no login behind it) has sent an agreement on: counted in the row itself, so the cap holds under parallel requests. Additive only.
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "device_resends" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "device_office_sends" integer DEFAULT 0 NOT NULL;
