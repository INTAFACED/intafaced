-- svc-protocol · the monthly ceiling on signatures at the owner's paid wallet provider (#11567)
-- Reversal: 20261129130000_protocol_paid_signatures.down.sql
--
-- One row per signature prepared for a person's own wallet at the owner's provider, under its business key
-- (paid-signature:<personId>:<action key>), in the calendar month (UTC) it was prepared. No money and no key material:
-- the ledger posts nothing.

CREATE TABLE IF NOT EXISTS "protocol"."paid_signatures" (
  "key"        text NOT NULL,
  "user_id"    text NOT NULL,
  -- YYYY-MM, UTC.
  "month"      text NOT NULL,
  "created_at" timestamptz NOT NULL,
  PRIMARY KEY ("key", "month"),
  CONSTRAINT "paid_signatures_month_ck" CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT "paid_signatures_key_ck" CHECK ("key" LIKE 'paid-signature:' || "user_id" || ':%')
);
CREATE INDEX IF NOT EXISTS "paid_signatures_month_idx" ON "protocol"."paid_signatures" ("month");
