-- What the owner's wallet signed so that the network never takes what it had signed for a version that was cancelled, or changed since.
-- `seen`: the token has taken that number, as of the newest block. `over`: as of a block that nothing can replace, or the time of what was signed has ended.
CREATE TABLE payout_desk.room_stops (
  payout_id uuid NOT NULL,
  version integer NOT NULL,
  signature text NOT NULL CHECK (signature ~ '^0x[0-9a-f]{130}$'),
  asked_at timestamptz NOT NULL DEFAULT now(),
  tried_at timestamptz,
  seen boolean NOT NULL DEFAULT false,
  over boolean NOT NULL DEFAULT false,
  PRIMARY KEY (payout_id, version),
  FOREIGN KEY (payout_id, version) REFERENCES payout_desk.payout_versions (payout_id, version)
);
CREATE INDEX room_stops_open ON payout_desk.room_stops (asked_at) WHERE NOT over;
