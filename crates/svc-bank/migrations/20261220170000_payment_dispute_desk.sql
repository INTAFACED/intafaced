-- The support desk that works disputes on personal payments: its owner terms, the questions an agent asks a party,
-- and which agent made each decision.
-- Reversal: 20261220170000_payment_dispute_desk.down.sql
--
-- Nothing here moves money or holds a balance. payment_dispute_desk_terms and payment_dispute_decision_limits are the
-- owner's published values, empty until published; the service seeds none and refuses at the call while they are
-- empty. A question is answered when the asked party adds a statement to the case after it was asked, so the
-- dispute's own tables stay the one record of what the parties said.

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_desk_terms" (
  "scope" text PRIMARY KEY,
  "queue_sla_hours" integer NOT NULL,
  "info_reply_hours" integer NOT NULL,
  "published_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payment_dispute_desk_terms_scope_ck" CHECK ("scope" = 'personal'),
  CONSTRAINT "payment_dispute_desk_terms_sla_ck" CHECK ("queue_sla_hours" BETWEEN 1 AND 8760),
  CONSTRAINT "payment_dispute_desk_terms_reply_ck" CHECK ("info_reply_hours" BETWEEN 1 AND 8760)
);

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_decision_limits" (
  "asset_id" text PRIMARY KEY,
  "solo_max" numeric(38, 18) NOT NULL,
  "published_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payment_dispute_decision_limits_asset_ck" CHECK (length(btrim("asset_id")) BETWEEN 1 AND 32),
  CONSTRAINT "payment_dispute_decision_limits_max_ck" CHECK ("solo_max" > 0)
);

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_desk_asks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "dispute_id" uuid NOT NULL REFERENCES "bank"."payment_disputes" ("id"),
  "ask_key" text NOT NULL,
  "party" text NOT NULL,
  "question" text NOT NULL,
  "asked_by" text NOT NULL,
  "after_seq" integer NOT NULL,
  "due_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payment_dispute_desk_asks_key_uq" UNIQUE ("dispute_id", "ask_key"),
  CONSTRAINT "payment_dispute_desk_asks_key_ck" CHECK (length(btrim("ask_key")) BETWEEN 8 AND 64),
  CONSTRAINT "payment_dispute_desk_asks_party_ck" CHECK ("party" IN ('sender', 'recipient')),
  CONSTRAINT "payment_dispute_desk_asks_question_ck" CHECK (
    char_length("question") BETWEEN 1 AND 1000 AND "question" !~ '[[:cntrl:]]'
  ),
  CONSTRAINT "payment_dispute_desk_asks_agent_ck" CHECK (length(btrim("asked_by")) > 0),
  CONSTRAINT "payment_dispute_desk_asks_seq_ck" CHECK ("after_seq" >= 1),
  CONSTRAINT "payment_dispute_desk_asks_due_ck" CHECK ("due_at" > "created_at")
);

CREATE INDEX IF NOT EXISTS "payment_dispute_desk_asks_case_idx"
  ON "bank"."payment_dispute_desk_asks" ("dispute_id", "created_at");

CREATE TABLE IF NOT EXISTS "bank"."payment_dispute_desk_decisions" (
  "dispute_id" uuid NOT NULL,
  "seq" integer NOT NULL,
  "kind" text NOT NULL,
  "agent_id" text NOT NULL,
  "approver_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("dispute_id", "seq"),
  CONSTRAINT "payment_dispute_desk_decisions_event_fk" FOREIGN KEY ("dispute_id", "seq")
    REFERENCES "bank"."payment_dispute_events" ("dispute_id", "seq"),
  CONSTRAINT "payment_dispute_desk_decisions_kind_ck" CHECK ("kind" IN ('decided', 'final_decision')),
  CONSTRAINT "payment_dispute_desk_decisions_agent_ck" CHECK (length(btrim("agent_id")) > 0),
  CONSTRAINT "payment_dispute_desk_decisions_second_ck" CHECK ("approver_id" IS NULL OR "approver_id" <> "agent_id")
);

COMMENT ON COLUMN "bank"."payment_dispute_decision_limits"."solo_max" IS 'money: a RECORD of the owner''s published limit on what one agent decides alone; no money path writes it';
