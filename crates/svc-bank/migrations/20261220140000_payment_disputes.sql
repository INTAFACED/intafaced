-- Disputes on personal payments: the case, its timeline, the recipient's offers, and the owner's published terms.
-- Reversal: 20261220140000_payment_disputes.down.sql
--
-- A case is a record of claims and decisions. It moves no money and holds no balance: payment_disputes.amount is a
-- copy of the disputed payment's amount, and payment_dispute_offers.amount is what the recipient offered to settle
-- for. payment_dispute_terms is the owner's published policy, empty until published; the service seeds no window,
-- deadline or reason, and refuses at the call while it is empty.

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_terms" (
  "scope" text PRIMARY KEY,
  "open_window_days" integer NOT NULL,
  "response_days" integer NOT NULL,
  "appeal_days" integer NOT NULL,
  "reasons" text[] NOT NULL,
  "published_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payment_dispute_terms_scope_ck" CHECK ("scope" = 'personal'),
  CONSTRAINT "payment_dispute_terms_window_ck" CHECK ("open_window_days" BETWEEN 1 AND 3650),
  CONSTRAINT "payment_dispute_terms_response_ck" CHECK ("response_days" BETWEEN 1 AND 365),
  CONSTRAINT "payment_dispute_terms_appeal_ck" CHECK ("appeal_days" BETWEEN 1 AND 365),
  CONSTRAINT "payment_dispute_terms_reasons_ck" CHECK (
    cardinality("reasons") BETWEEN 1 AND 5
    AND "reasons" <@ ARRAY['not_received', 'not_as_described', 'wrong_amount', 'duplicate', 'other']::text[]
  )
);

CREATE TABLE IF NOT EXISTS "bank"."payment_disputes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "transfer_id" text NOT NULL REFERENCES "bank"."personal_transfers" ("transfer_id"),
  "sender_user_id" text NOT NULL,
  "recipient_user_id" text NOT NULL,
  "sender_handle" text,
  "recipient_handle" text,
  "asset_id" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  "reason" text NOT NULL,
  "details" text NOT NULL,
  "route" text NOT NULL,
  "status" text NOT NULL,
  "outcome" text,
  "decision" text,
  "appealed_by" text,
  "response_due_at" timestamptz NOT NULL,
  "appeal_due_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payment_disputes_transfer_uq" UNIQUE ("transfer_id"),
  CONSTRAINT "payment_disputes_parties_ck" CHECK ("sender_user_id" <> "recipient_user_id"),
  CONSTRAINT "payment_disputes_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "payment_disputes_reason_ck" CHECK (
    "reason" IN ('not_received', 'not_as_described', 'wrong_amount', 'duplicate', 'other')
  ),
  CONSTRAINT "payment_disputes_details_ck" CHECK (
    char_length("details") BETWEEN 1 AND 1000 AND "details" !~ '[[:cntrl:]]'
  ),
  CONSTRAINT "payment_disputes_route_ck" CHECK ("route" IN ('recipient', 'review')),
  CONSTRAINT "payment_disputes_status_ck" CHECK (
    "status" IN ('awaiting_response', 'contested', 'claim', 'decided', 'appealed', 'closed')
  ),
  CONSTRAINT "payment_disputes_outcome_ck" CHECK (
    ("status" = 'closed') = ("outcome" IS NOT NULL)
    AND ("outcome" IS NULL OR "outcome" IN ('withdrawn', 'recipient_accepted', 'settled', 'for_sender', 'for_recipient'))
  ),
  CONSTRAINT "payment_disputes_decision_ck" CHECK (
    ("decision" IS NULL OR "decision" IN ('sender', 'recipient'))
    AND ("status" NOT IN ('decided', 'appealed') OR ("decision" IS NOT NULL AND "appeal_due_at" IS NOT NULL))
  ),
  CONSTRAINT "payment_disputes_appeal_ck" CHECK (
    ("appealed_by" IS NULL OR "appealed_by" IN ('sender', 'recipient'))
    AND ("status" <> 'appealed' OR "appealed_by" IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS "payment_disputes_sender_idx"
  ON "bank"."payment_disputes" ("sender_user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "payment_disputes_recipient_idx"
  ON "bank"."payment_disputes" ("recipient_user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_offers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "dispute_id" uuid NOT NULL REFERENCES "bank"."payment_disputes" ("id"),
  "offer_key" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  "note" text,
  "status" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "answered_at" timestamptz,
  CONSTRAINT "payment_dispute_offers_key_uq" UNIQUE ("dispute_id", "offer_key"),
  CONSTRAINT "payment_dispute_offers_key_ck" CHECK (length(btrim("offer_key")) BETWEEN 8 AND 64),
  CONSTRAINT "payment_dispute_offers_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "payment_dispute_offers_note_ck" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 500 AND "note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "payment_dispute_offers_status_ck" CHECK ("status" IN ('pending', 'accepted', 'declined', 'lapsed')),
  CONSTRAINT "payment_dispute_offers_answered_ck" CHECK (("status" = 'pending') = ("answered_at" IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS "payment_dispute_offers_one_pending_uq"
  ON "bank"."payment_dispute_offers" ("dispute_id") WHERE "status" = 'pending';

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_events" (
  "dispute_id" uuid NOT NULL REFERENCES "bank"."payment_disputes" ("id"),
  "seq" integer NOT NULL,
  "kind" text NOT NULL,
  "actor" text NOT NULL,
  "body" text,
  "offer_id" uuid REFERENCES "bank"."payment_dispute_offers" ("id"),
  "event_key" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("dispute_id", "seq"),
  CONSTRAINT "payment_dispute_events_key_uq" UNIQUE ("dispute_id", "event_key"),
  CONSTRAINT "payment_dispute_events_seq_ck" CHECK ("seq" >= 1),
  CONSTRAINT "payment_dispute_events_kind_ck" CHECK ("kind" IN (
    'opened', 'evidence', 'accepted', 'contested', 'offer_made', 'offer_accepted', 'offer_declined', 'escalated',
    'withdrawn', 'decided', 'decision_accepted', 'appealed', 'final_decision'
  )),
  CONSTRAINT "payment_dispute_events_actor_ck" CHECK ("actor" IN ('sender', 'recipient', 'review')),
  CONSTRAINT "payment_dispute_events_body_ck" CHECK (
    "body" IS NULL OR (char_length("body") BETWEEN 1 AND 2000 AND "body" !~ '[[:cntrl:]]')
  )
);

COMMENT ON COLUMN "bank"."payment_disputes"."amount" IS 'money: a RECORD of the disputed payment''s amount, copied once when the case opens; no money path writes it';
COMMENT ON COLUMN "bank"."payment_dispute_offers"."amount" IS 'money: a RECORD of what the recipient offered to settle for; no money path writes it';
