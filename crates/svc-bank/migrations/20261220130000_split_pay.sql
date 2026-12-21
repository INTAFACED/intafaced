-- Split a bill with friends and settle up the group (J-pay-07: PP-send-request-15, -16, -17).
--
-- No balance column and no second book. A bill split is a record of how one bill was cut; each other person's part is
-- asked for with an ordinary payment request (bank.personal_requests), which is paid through the person-to-person send.
-- A payment group keeps its members and expenses here; a member's balance is computed on read from those expenses and
-- from the posted sends between members that carry the group's reference (bank.personal_transfers), never stored.
-- split_pay_terms is the owner's published limits, one row per asset, empty until the owner publishes them; the
-- service seeds nothing and refuses bank.split_terms_unset without a row.
--
-- Reversal: 20261220130000_split_pay.down.sql

CREATE TABLE IF NOT EXISTS "bank"."split_pay_terms" (
  "asset_id" text PRIMARY KEY,
  "max_people" integer NOT NULL,
  "max_amount" numeric(38, 18) NOT NULL,
  "published_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "split_pay_terms_asset_ck" CHECK (length(btrim("asset_id")) BETWEEN 1 AND 16),
  CONSTRAINT "split_pay_terms_people_ck" CHECK ("max_people" BETWEEN 2 AND 50),
  CONSTRAINT "split_pay_terms_amount_ck" CHECK ("max_amount" > 0)
);

CREATE TABLE IF NOT EXISTS "bank"."bill_splits" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "idempotency_key" text NOT NULL,
  "payee_user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "total" numeric(38, 18) NOT NULL,
  "mode" text NOT NULL,
  "note" text,
  "expires_at" timestamptz NOT NULL,
  "source_kind" text,
  "source_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "bill_splits_key_ck" CHECK (length(btrim("idempotency_key")) BETWEEN 8 AND 64),
  CONSTRAINT "bill_splits_total_ck" CHECK ("total" > 0),
  CONSTRAINT "bill_splits_mode_ck" CHECK ("mode" IN ('even', 'exact')),
  CONSTRAINT "bill_splits_note_ck" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 140 AND "note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "bill_splits_source_ck" CHECK (
    ("source_kind" IS NULL AND "source_id" IS NULL)
    OR ("source_kind" IN ('card', 'transfer') AND char_length("source_id") BETWEEN 1 AND 64)
  ),
  CONSTRAINT "bill_splits_idem_uq" UNIQUE ("payee_user_id", "idempotency_key")
);

-- A past purchase is split once.
CREATE UNIQUE INDEX IF NOT EXISTS "bill_splits_source_uq"
  ON "bank"."bill_splits" ("source_kind", "source_id") WHERE "source_kind" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "bank"."bill_split_parts" (
  "split_id" uuid NOT NULL REFERENCES "bank"."bill_splits" ("id"),
  "position" integer NOT NULL,
  "user_id" text NOT NULL,
  "handle" text,
  "amount" numeric(38, 18) NOT NULL,
  "request_id" uuid REFERENCES "bank"."personal_requests" ("id"),
  "refusal_code" text,
  PRIMARY KEY ("split_id", "position"),
  CONSTRAINT "bill_split_parts_position_ck" CHECK ("position" >= 0),
  CONSTRAINT "bill_split_parts_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "bill_split_parts_user_uq" UNIQUE ("split_id", "user_id"),
  CONSTRAINT "bill_split_parts_request_uq" UNIQUE ("request_id")
);

CREATE INDEX IF NOT EXISTS "bill_split_parts_user_idx" ON "bank"."bill_split_parts" ("user_id");

CREATE TABLE IF NOT EXISTS "bank"."pay_groups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "idempotency_key" text NOT NULL,
  "created_by" text NOT NULL,
  "name" text NOT NULL,
  "asset_id" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "pay_groups_key_ck" CHECK (length(btrim("idempotency_key")) BETWEEN 8 AND 64),
  CONSTRAINT "pay_groups_name_ck" CHECK (char_length("name") BETWEEN 1 AND 60 AND "name" !~ '[[:cntrl:]]'),
  CONSTRAINT "pay_groups_asset_ck" CHECK (length(btrim("asset_id")) BETWEEN 1 AND 16),
  CONSTRAINT "pay_groups_idem_uq" UNIQUE ("created_by", "idempotency_key")
);

CREATE TABLE IF NOT EXISTS "bank"."pay_group_members" (
  "group_id" uuid NOT NULL REFERENCES "bank"."pay_groups" ("id"),
  "user_id" text NOT NULL,
  "handle" text,
  "ordinal" integer NOT NULL,
  "added_by" text NOT NULL,
  "added_at" timestamptz NOT NULL DEFAULT now(),
  "left_at" timestamptz,
  PRIMARY KEY ("group_id", "user_id"),
  CONSTRAINT "pay_group_members_ordinal_ck" CHECK ("ordinal" >= 0),
  CONSTRAINT "pay_group_members_ordinal_uq" UNIQUE ("group_id", "ordinal")
);

CREATE INDEX IF NOT EXISTS "pay_group_members_user_idx"
  ON "bank"."pay_group_members" ("user_id") WHERE "left_at" IS NULL;

CREATE TABLE IF NOT EXISTS "bank"."pay_group_expenses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "group_id" uuid NOT NULL REFERENCES "bank"."pay_groups" ("id"),
  "idempotency_key" text NOT NULL,
  "paid_by" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  "mode" text NOT NULL,
  "note" text,
  "created_by" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "pay_group_expenses_key_ck" CHECK (length(btrim("idempotency_key")) BETWEEN 8 AND 64),
  CONSTRAINT "pay_group_expenses_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "pay_group_expenses_mode_ck" CHECK ("mode" IN ('even', 'exact')),
  CONSTRAINT "pay_group_expenses_note_ck" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 140 AND "note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "pay_group_expenses_idem_uq" UNIQUE ("group_id", "idempotency_key")
);

CREATE TABLE IF NOT EXISTS "bank"."pay_group_expense_parts" (
  "expense_id" uuid NOT NULL REFERENCES "bank"."pay_group_expenses" ("id"),
  "position" integer NOT NULL,
  "user_id" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  PRIMARY KEY ("expense_id", "position"),
  CONSTRAINT "pay_group_expense_parts_position_ck" CHECK ("position" >= 0),
  CONSTRAINT "pay_group_expense_parts_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "pay_group_expense_parts_user_uq" UNIQUE ("expense_id", "user_id")
);

-- The group's settling sends are found by their reference.
CREATE INDEX IF NOT EXISTS "personal_transfers_group_reference_idx"
  ON "bank"."personal_transfers" ("reference") WHERE "reference" LIKE 'group:%';

COMMENT ON COLUMN "bank"."split_pay_terms"."max_amount" IS 'money: the owner''s LIMIT on one split bill or group expense; never written by a money path';
COMMENT ON COLUMN "bank"."bill_splits"."total" IS 'money: a RECORD of the bill a person split; written once, never posted';
COMMENT ON COLUMN "bank"."bill_split_parts"."amount" IS 'money: a RECORD of one person''s part of a split bill; its payment request carries what is asked';
COMMENT ON COLUMN "bank"."pay_group_expenses"."amount" IS 'money: a RECORD of what one member paid for the group; written once, never posted';
COMMENT ON COLUMN "bank"."pay_group_expense_parts"."amount" IS 'money: a RECORD of one member''s part of a group expense; written once, never posted';
