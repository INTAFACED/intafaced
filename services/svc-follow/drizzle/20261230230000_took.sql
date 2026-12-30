-- How long the newest looks took to be read, so that whoever waits is told what is true just now. No row says whose look it was, or at whom.
CREATE TABLE follow.took (
  at timestamptz NOT NULL DEFAULT now(),
  ms integer NOT NULL CHECK (ms >= 0)
);
CREATE INDEX took_newest ON follow.took (at DESC);
-- Of one that lets others go in between: what its rounds took until now.
ALTER TABLE follow.looks ADD COLUMN spent_ms integer NOT NULL DEFAULT 0;
