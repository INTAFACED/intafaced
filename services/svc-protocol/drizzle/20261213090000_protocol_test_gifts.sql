-- svc-protocol · the beta's TEST USDC gift: where the beta box's send stands, per person (#15481)
-- Reversal: 20261213090000_protocol_test_gifts.down.sql
--
-- The beta box sends 25 TEST USDC on the venue's test network to each invited tester and reports here how the send
-- stands, so the sign-up's Arriving track reads it instead of guessing. One row per person: the box's latest report.
-- It records no money of INTAFACED's: the gift is TEST money on a test network, sent from the box's own TEST account.
CREATE TABLE IF NOT EXISTS "protocol"."test_gifts" (
  "user_id" uuid PRIMARY KEY,
  "address" text NOT NULL,
  "state" text NOT NULL CHECK ("state" IN ('queued', 'sent', 'accepted', 'failed')),
  "retrying" boolean NOT NULL,
  "at" timestamptz NOT NULL,
  "reported_at" timestamptz NOT NULL DEFAULT now()
);
