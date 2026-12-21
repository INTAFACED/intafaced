-- PP-send-request-23 (J-pay-09): a member's personal payment link and one-time links.
--
-- A link is an instruction to pay its owner, an existing member. It holds no money and reserves nothing. Paying one
-- is a person-to-person send through `transfers.toUser`, so the money record is that send's `personal_transfers` row
-- and its ledger entry. This table has no balance and keeps no second book.
--
-- A one-time link is claimed by one payer, under a row lock, before its send. Its send's transfer id is fixed by the
-- link (`paylink:<link_id>`), so the ledger's idempotency key permits at most one send for the link even if a claim
-- were lost. A claim whose send is proven never to have happened (no send row, no review, no ledger entry under the
-- key) is released, so a payer with too little money cannot burn someone else's link.
--
-- Reversal: 20261220140000_pay_links.down.sql

CREATE TABLE IF NOT EXISTS "bank"."pay_links" (
  -- Unguessable: 20 characters of base32 (100 random bits) drawn by the service; it is what a QR code carries.
  "link_id" text PRIMARY KEY,
  "owner_user_id" text NOT NULL,
  "kind" text NOT NULL,
  -- The owner's own key for the create call, so a retried create returns the same link.
  "client_key" text NOT NULL,
  "asset_id" text,
  "amount" numeric(38, 18),
  "note" text,
  -- Chosen by the owner, or none. No lifetime is imposed by the service.
  "expires_at" timestamptz,
  "status" text NOT NULL DEFAULT 'active',
  -- A one-time link's claim: who is paying it and under which transfer id.
  "claimed_by" text,
  "claim_transfer_id" text,
  "claimed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "revoked_at" timestamptz,
  CONSTRAINT "pay_links_id_ck" CHECK ("link_id" ~ '^[a-z2-7]{20}$'),
  CONSTRAINT "pay_links_kind_ck" CHECK ("kind" IN ('personal', 'one_time')),
  CONSTRAINT "pay_links_key_ck" CHECK (length(btrim("client_key")) BETWEEN 8 AND 64),
  CONSTRAINT "pay_links_amount_ck" CHECK ("amount" IS NULL OR "amount" > 0),
  CONSTRAINT "pay_links_amount_asset_ck" CHECK ("amount" IS NULL OR "asset_id" IS NOT NULL),
  CONSTRAINT "pay_links_note_ck" CHECK (
    "note" IS NULL OR (char_length("note") BETWEEN 1 AND 140 AND "note" !~ '[[:cntrl:]]')
  ),
  CONSTRAINT "pay_links_status_ck" CHECK ("status" IN ('active', 'revoked')),
  CONSTRAINT "pay_links_revoked_ck" CHECK (("status" = 'revoked') = ("revoked_at" IS NOT NULL)),
  CONSTRAINT "pay_links_claim_ck" CHECK (
    ("claimed_by" IS NULL AND "claim_transfer_id" IS NULL AND "claimed_at" IS NULL)
    OR ("kind" = 'one_time' AND "claimed_by" IS NOT NULL AND "claim_transfer_id" = 'paylink:' || "link_id"
        AND "claimed_at" IS NOT NULL AND "claimed_by" <> "owner_user_id")
  ),
  CONSTRAINT "pay_links_key_uq" UNIQUE ("owner_user_id", "client_key")
);

-- One live personal link per member.
CREATE UNIQUE INDEX IF NOT EXISTS "pay_links_one_personal_uq"
  ON "bank"."pay_links" ("owner_user_id") WHERE "kind" = 'personal' AND "status" = 'active';

CREATE INDEX IF NOT EXISTS "pay_links_owner_idx"
  ON "bank"."pay_links" ("owner_user_id", "created_at" DESC);

COMMENT ON COLUMN "bank"."pay_links"."amount" IS 'money: the INSTRUCTION a link fixes for its payer; never summed, nothing is reserved against it, and the send it starts is the record';
