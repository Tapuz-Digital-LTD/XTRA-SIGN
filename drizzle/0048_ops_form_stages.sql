-- Operations forms: the team's own stages after the customer is done ("נראות נשלחה", …), as a history of who marked what and when. Additive only.
ALTER TABLE "ops_forms" ADD COLUMN IF NOT EXISTS "stage_history" jsonb DEFAULT '[]'::jsonb NOT NULL;
