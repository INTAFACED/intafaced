-- Who ended a security lock for its owner, who approved it, and why. Empty: the owner's own wait ended it, or it still holds.
ALTER TABLE "identity"."account_security_locks"
  ADD COLUMN IF NOT EXISTS "ended_by" uuid,
  ADD COLUMN IF NOT EXISTS "ended_approved_by" uuid,
  ADD COLUMN IF NOT EXISTS "end_reason" text;

-- A lock that support set ends through support alone, so a wait its owner began before that rule no longer runs.
UPDATE "identity"."account_security_locks" SET "unlock_requested_at" = NULL, "unlocks_at" = NULL
  WHERE "state" = 'locked' AND "set_by" = 'support' AND "unlocks_at" > now();
