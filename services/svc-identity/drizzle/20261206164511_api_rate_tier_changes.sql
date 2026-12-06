-- Founder-set rate-limit tiers (DV-limits-01, J-developer-18 #2): a founder sets one tier's burst and refill from the
-- console, with a reason. The owner value IDENTITY_API_RATE_LIMITS still names which tiers exist and the grant ceiling,
-- and a blank owner value keeps every tier blank whatever is saved here. A tier's value in force is its newest row here,
-- else the owner value's.
--
-- Append-only: one row per save, written in the save's own transaction, so each row is both the value saved and its one
-- audit entry. Saves take the table's lock one at a time, so "seq" is the order they were saved in, and a tier's
-- newest row is its highest "seq". It holds no foreign key, so it outlives the founder it names.
--
-- Reversal: 20261206164511_api_rate_tier_changes.down.sql

CREATE TABLE IF NOT EXISTS "identity"."api_rate_tier_changes" (
  "id"                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "seq"                        bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  "tier_id"                    text NOT NULL,
  "burst"                      integer NOT NULL,
  "refill_per_minute"          integer NOT NULL,
  "burst_before"               integer NOT NULL,
  "refill_per_minute_before"   integer NOT NULL,
  "actor_id"                   uuid NOT NULL,
  "reason"                     text NOT NULL,
  "created_at"                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "api_rate_tier_changes_tier_ck" CHECK ("tier_id" IN ('base', 'sandbox', 'user')),
  CONSTRAINT "api_rate_tier_changes_values_ck" CHECK (
    "burst" > 0 AND "refill_per_minute" > 0 AND "burst_before" > 0 AND "refill_per_minute_before" > 0
  ),
  CONSTRAINT "api_rate_tier_changes_reason_ck" CHECK (char_length("reason") BETWEEN 4 AND 500)
);
CREATE INDEX IF NOT EXISTS "api_rate_tier_changes_tier_idx" ON "identity"."api_rate_tier_changes" ("tier_id", "seq" DESC);
