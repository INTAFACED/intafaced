-- intafaced:destructive drops "token"."yield_window_sources", the per-module
-- amounts each yield window swept. The money lives in the ledger; after a drop a
-- crashed window falls back to reading the live fee pots and may not resume.

DROP TABLE IF EXISTS "token"."yield_window_sources";
