-- WHEN A WITHDRAWAL LAST ASKED THE LEDGER FOR ITS HOLD.
--
-- A hold post whose reply was lost may still commit for up to the ledger's in-flight bound
-- (`POST_IN_FLIGHT_BOUND_SECONDS`). `withdraw` stamps this, committed, just before it asks for the hold, on every attempt
-- and retry. A cancel of a `pending` row whose hold is not on the ledger yet waits until the bound has passed since this
-- time, then decides from the hold's key, so a late hold can never land under a row already marked cancelled. NULL on a
-- row whose hold was never asked for, and on rows from before.
ALTER TABLE "pay"."withdrawals" ADD COLUMN IF NOT EXISTS "hold_attempted_at" timestamptz;
