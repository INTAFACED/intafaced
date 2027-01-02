-- What was read for a look stays with it until it is answered, so neither a full line nor a fault makes anybody read it a second time. It goes when
-- the look goes.
CREATE TABLE follow.first_readings (
  look uuid PRIMARY KEY REFERENCES follow.looks (id) ON DELETE CASCADE,
  from_ms bigint NOT NULL,
  until_ms bigint NOT NULL,
  read_at timestamptz NOT NULL,
  reading text NOT NULL,
  -- What holding cost, piece by piece: each entry is one piece.
  funding jsonb NOT NULL DEFAULT '[]'
);
-- One that could not be read is not tried again before then, and those behind it go on meanwhile.
ALTER TABLE follow.looks ADD COLUMN try_at timestamptz;
