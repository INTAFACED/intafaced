-- What left a made wallet on a real network lately, for the lock on real money (packages/real-money-lock): the sum and the new entry are one step, and it is
-- written before anything is sent. Nothing is taken back, also when the network turned the payment down: counted too often is the safe side.
CREATE TABLE "protocol"."real_money_taken" (
  "purpose" text NOT NULL,
  -- What it is for, the same on every try: network, wallet, number and what it does.
  "key" text NOT NULL,
  "account" text NOT NULL,
  "usd" numeric(78, 18) NOT NULL CHECK ("usd" > 0),
  "at_ms" bigint NOT NULL,
  PRIMARY KEY ("purpose", "key")
);
CREATE INDEX "real_money_taken_at" ON "protocol"."real_money_taken" ("purpose", "at_ms");

-- What each person handed in during the last hour, by the hash of what stands under the signature: one thing signed twice is one.
CREATE TABLE "protocol"."wallet_send_hours" (
  "user_id" text NOT NULL,
  "what" text NOT NULL,
  "at" timestamptz NOT NULL,
  PRIMARY KEY ("user_id", "what")
);
