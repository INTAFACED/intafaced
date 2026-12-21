-- PP-disputes-safety-10 (J-pay-15): a person who sent a payment asks its recipient for some or all of it back, and the
-- recipient refunds all or part of what they received. Additions only: no existing table changes.
--
-- A refund is one ledger post (`bankTransfer`, key `bank.transfer.p2p:<transfer_id>:<sequence>`, sequence >= 1; a send
-- itself is always occurrence 0). The ledger holds the money; these rows are the instruction and its state, written
-- before the post, and never summed into a balance. What may still be refunded is the payment's amount less every
-- refund row of it (reserved or posted), read under a lock on the payment's row.
--
-- Reversal: 20261220150000_personal_refunds.down.sql

CREATE TABLE IF NOT EXISTS "bank"."personal_refund_asks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "idempotency_key" text NOT NULL,
  -- The payment asked about: `bank.personal_transfers.transfer_id`, posted.
  "transfer_id" text NOT NULL,
  -- Who asks: the payment's sender. Who answers: its recipient.
  "asker_user_id" text NOT NULL,
  "recipient_user_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  "note" text,
  -- An ask nobody answers stays open: it has no expiry of its own.
  "status" text NOT NULL DEFAULT 'open',
  "refund_id" text,
  "decline_note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "decided_at" timestamptz,
  CONSTRAINT "personal_refund_asks_key_ck" CHECK (length(btrim("idempotency_key")) BETWEEN 8 AND 64),
  CONSTRAINT "personal_refund_asks_parties_ck" CHECK ("asker_user_id" <> "recipient_user_id"),
  CONSTRAINT "personal_refund_asks_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "personal_refund_asks_note_ck" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 140 AND "note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "personal_refund_asks_decline_note_ck" CHECK (
    "decline_note" IS NULL OR (char_length("decline_note") BETWEEN 1 AND 140 AND "decline_note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "personal_refund_asks_status_ck" CHECK ("status" IN ('open', 'declined', 'cancelled', 'refunded')),
  CONSTRAINT "personal_refund_asks_refunded_ck" CHECK (
    ("status" = 'refunded' AND "refund_id" IS NOT NULL) OR ("status" <> 'refunded' AND "refund_id" IS NULL)
  ),
  CONSTRAINT "personal_refund_asks_decided_ck" CHECK (("status" = 'open') = ("decided_at" IS NULL)),
  CONSTRAINT "personal_refund_asks_idem_uq" UNIQUE ("asker_user_id", "idempotency_key")
);

-- One open ask per payment.
CREATE UNIQUE INDEX IF NOT EXISTS "personal_refund_asks_open_uq"
  ON "bank"."personal_refund_asks" ("transfer_id")
  WHERE "status" = 'open';

CREATE INDEX IF NOT EXISTS "personal_refund_asks_recipient_idx"
  ON "bank"."personal_refund_asks" ("recipient_user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "personal_refund_asks_asker_idx"
  ON "bank"."personal_refund_asks" ("asker_user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "bank"."personal_refunds" (
  -- `refund:<transfer_id>:<sequence>`: the business key of the n-th refund of one payment.
  "refund_id" text PRIMARY KEY,
  "transfer_id" text NOT NULL,
  "sequence" integer NOT NULL,
  -- The refunder (the payment's recipient) and the space debited; who gets it back (the payment's sender) and the
  -- space credited, both fixed when the refund is reserved so a retry posts the same entries.
  "from_user_id" text NOT NULL,
  "from_space_id" uuid NOT NULL,
  "to_user_id" text NOT NULL,
  "to_space_id" uuid NOT NULL,
  "asset_id" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  "ask_id" uuid,
  "note" text,
  "status" text NOT NULL DEFAULT 'reserved',
  "ledger_tx_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "posted_at" timestamptz,
  CONSTRAINT "personal_refunds_id_ck" CHECK ("refund_id" = 'refund:' || "transfer_id" || ':' || "sequence"::text),
  CONSTRAINT "personal_refunds_sequence_ck" CHECK ("sequence" >= 1),
  CONSTRAINT "personal_refunds_parties_ck" CHECK ("from_user_id" <> "to_user_id"),
  CONSTRAINT "personal_refunds_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "personal_refunds_note_ck" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 140 AND "note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "personal_refunds_status_ck" CHECK ("status" IN ('reserved', 'posted')),
  CONSTRAINT "personal_refunds_posted_tx_ck" CHECK (
    ("status" = 'posted' AND "ledger_tx_id" IS NOT NULL AND "posted_at" IS NOT NULL)
    OR ("status" = 'reserved' AND "ledger_tx_id" IS NULL AND "posted_at" IS NULL)
  ),
  CONSTRAINT "personal_refunds_sequence_uq" UNIQUE ("transfer_id", "sequence"),
  CONSTRAINT "personal_refunds_ledger_uq" UNIQUE ("ledger_tx_id"),
  CONSTRAINT "personal_refunds_ask_uq" UNIQUE ("ask_id")
);

CREATE INDEX IF NOT EXISTS "personal_refunds_reserved_idx"
  ON "bank"."personal_refunds" ("created_at")
  WHERE "status" = 'reserved';
