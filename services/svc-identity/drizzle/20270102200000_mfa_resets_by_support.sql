-- A reset that two of the staff opened takes every second step, and not the authenticator alone.
ALTER TABLE "identity"."mfa_resets" ADD COLUMN IF NOT EXISTS "by_support" boolean DEFAULT false NOT NULL;
