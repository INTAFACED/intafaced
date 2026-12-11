-- #10402: a yield window remembers what it swept from each fee pot.
--
-- The weekly job read its sources from the live `houseFees` pots on every run.
-- After a crash between the sweep and the last payout, the retry read pots the
-- first run had already emptied and refused `token.nothing_to_distribute`, so
-- the missed stakers' share stayed in the rewards engine.
--
-- Each module's amount is now written with the window header, in the same
-- transaction, and a re-run sweeps and pays from these rows instead of reading
-- the pots again. Windows claimed before this migration have no rows here and
-- keep the old reading.
CREATE TABLE IF NOT EXISTS "token"."yield_window_sources" (
  "window_id" text NOT NULL REFERENCES "token"."yield_windows" ("window_id"),
  "module"    text NOT NULL,
  -- Written once at claim; the sweep key is (window, module), so this is the
  -- one amount that key may ever move.
  "amount"    numeric(38, 18) NOT NULL,
  PRIMARY KEY ("window_id", "module")
);

ALTER TABLE "token"."yield_window_sources" DROP CONSTRAINT IF EXISTS "yield_window_sources_amount_positive_ck";
ALTER TABLE "token"."yield_window_sources" ADD CONSTRAINT "yield_window_sources_amount_positive_ck"
  CHECK ("amount" > 0 AND "amount" <> 'NaN'::numeric);
