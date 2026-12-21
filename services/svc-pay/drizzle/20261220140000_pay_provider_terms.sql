-- PROVIDER TERMS: WHAT A PAYMENT PROVIDER CHARGES INTAFACED AND WHAT IT HOLDS BACK (PH-merchant-01).
--
-- The owner records each provider's contract here: its fee schedule (one line per settlement asset: the asset's
-- decimal places at the provider, a percentage and a fixed amount), how it rounds, and its reserve terms (none, or a
-- rolling share of each settlement held for a number of days, taken from the gross or the net amount). Every part may
-- stay blank; a blank part refuses with a typed error where it is used, never at start-up. No fee line at the
-- provider's current version means the fee schedule is blank. Each edit raises the provider's version by one, writes
-- that version's fee lines and appends an event; fee lines and events are never changed, a provider is never deleted
-- and its id never changes. These are contract terms only. Not money: nothing here posts to the ledger.

CREATE TABLE IF NOT EXISTS "pay"."provider_terms" (
  "provider_id"       text PRIMARY KEY CONSTRAINT "provider_terms_id_format" CHECK ("provider_id" ~ '^[a-z][a-z0-9-]{1,39}$'),
  "rounding"          text CONSTRAINT "provider_terms_rounding_known" CHECK ("rounding" IS NULL OR "rounding" IN ('half_up', 'half_even', 'down', 'up')),
  "reserve_kind"      text CONSTRAINT "provider_terms_reserve_kind_known" CHECK ("reserve_kind" IS NULL OR "reserve_kind" IN ('none', 'rolling')),
  "reserve_percent"   numeric(5, 2) CONSTRAINT "provider_terms_reserve_range" CHECK ("reserve_percent" IS NULL OR ("reserve_percent" > 0 AND "reserve_percent" <= 100)),
  "reserve_hold_days" integer CONSTRAINT "provider_terms_hold_range" CHECK ("reserve_hold_days" IS NULL OR "reserve_hold_days" BETWEEN 1 AND 3650),
  "reserve_basis"     text CONSTRAINT "provider_terms_reserve_basis_known" CHECK ("reserve_basis" IS NULL OR "reserve_basis" IN ('gross', 'net')),
  "version"           integer NOT NULL CONSTRAINT "provider_terms_version_positive" CHECK ("version" >= 1),
  "updated_at"        timestamptz NOT NULL DEFAULT now(),
  "updated_by"        text NOT NULL CONSTRAINT "provider_terms_actor_not_blank" CHECK (length(btrim("updated_by")) > 0),
  CONSTRAINT "provider_terms_reserve_whole" CHECK (
    ("reserve_kind" = 'rolling' AND "reserve_percent" IS NOT NULL AND "reserve_hold_days" IS NOT NULL AND "reserve_basis" IS NOT NULL)
    OR ("reserve_kind" IS DISTINCT FROM 'rolling' AND "reserve_percent" IS NULL AND "reserve_hold_days" IS NULL AND "reserve_basis" IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS "pay"."provider_fee_lines" (
  "provider_id" text NOT NULL REFERENCES "pay"."provider_terms"("provider_id"),
  "version"     integer NOT NULL CONSTRAINT "provider_fee_lines_version_positive" CHECK ("version" >= 1),
  "asset_code"  text NOT NULL CONSTRAINT "provider_fee_lines_asset_format" CHECK ("asset_code" ~ '^[A-Z0-9]{1,16}$'),
  "decimals"    integer NOT NULL CONSTRAINT "provider_fee_lines_decimals_range" CHECK ("decimals" BETWEEN 0 AND 18),
  "percent"     numeric(6, 4) NOT NULL CONSTRAINT "provider_fee_lines_percent_range" CHECK ("percent" >= 0 AND "percent" < 100),
  "fixed"       numeric(38, 18) NOT NULL CONSTRAINT "provider_fee_lines_fixed_range" CHECK ("fixed" >= 0),
  PRIMARY KEY ("provider_id", "version", "asset_code"),
  CONSTRAINT "provider_fee_lines_fixed_precision" CHECK ("fixed" = round("fixed", "decimals"))
);

CREATE TABLE IF NOT EXISTS "pay"."provider_terms_events" (
  "seq"         bigserial PRIMARY KEY,
  "provider_id" text NOT NULL REFERENCES "pay"."provider_terms"("provider_id"),
  "version"     integer NOT NULL CONSTRAINT "provider_terms_events_version_positive" CHECK ("version" >= 1),
  "actor_id"    text NOT NULL CONSTRAINT "provider_terms_events_actor_not_blank" CHECK (length(btrim("actor_id")) > 0),
  "before"      jsonb,
  "after"       jsonb NOT NULL,
  "reason"      text NOT NULL CONSTRAINT "provider_terms_events_reason_len" CHECK (length(btrim("reason")) BETWEEN 3 AND 500),
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "provider_terms_events_one_per_version" UNIQUE ("provider_id", "version")
);

CREATE INDEX IF NOT EXISTS "provider_terms_events_provider_idx" ON "pay"."provider_terms_events" ("provider_id", "seq" DESC);

CREATE OR REPLACE FUNCTION "pay"."provider_terms_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'pay.% is append-only: % is not permitted.', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS "provider_terms_events_append_only_trg" ON "pay"."provider_terms_events";
CREATE TRIGGER "provider_terms_events_append_only_trg"
  BEFORE UPDATE OR DELETE ON "pay"."provider_terms_events"
  FOR EACH ROW EXECUTE FUNCTION "pay"."provider_terms_append_only"();

DROP TRIGGER IF EXISTS "provider_fee_lines_append_only_trg" ON "pay"."provider_fee_lines";
CREATE TRIGGER "provider_fee_lines_append_only_trg"
  BEFORE UPDATE OR DELETE ON "pay"."provider_fee_lines"
  FOR EACH ROW EXECUTE FUNCTION "pay"."provider_terms_append_only"();

CREATE OR REPLACE FUNCTION "pay"."provider_terms_versioned"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.provider_terms rows are kept: DELETE is not permitted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."provider_id" IS DISTINCT FROM OLD."provider_id" OR NEW."version" <> OLD."version" + 1 THEN
    RAISE EXCEPTION 'pay.provider_terms: a provider keeps its id and each edit raises its version by one.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "provider_terms_versioned_trg" ON "pay"."provider_terms";
CREATE TRIGGER "provider_terms_versioned_trg"
  BEFORE UPDATE OR DELETE ON "pay"."provider_terms"
  FOR EACH ROW EXECUTE FUNCTION "pay"."provider_terms_versioned"();
