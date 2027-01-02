-- The limit is about any 24 hours of real sending. So what is known counts from when it went, and what isn't counts for as long as it can still go.
-- The last moment at which this move can go, and `at` is the first. Empty: it went at `at`.
ALTER TABLE money.elsewhere ADD COLUMN until timestamptz;
-- When what left under this number of a wallet left, in seconds as the network says it.
ALTER TABLE money.sends ADD COLUMN went_at bigint;
-- What really left under this number of the token, to whomever, and when, once a final block shows it. A cancelled one is 0.
ALTER TABLE money.signatures ADD COLUMN went numeric(38, 0) CHECK (went >= 0);
ALTER TABLE money.signatures ADD COLUMN went_at bigint;
ALTER TABLE money.signatures ADD CONSTRAINT signatures_went CHECK ((went IS NULL) = (went_at IS NULL) AND (went IS NULL OR over_at IS NULL));
DROP INDEX money.signatures_open;
CREATE INDEX signatures_open ON money.signatures (dies_at) WHERE over_at IS NULL AND went IS NULL;
