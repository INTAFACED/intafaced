-- Another wallet that somebody asked to be paid into. It counts a day later, and until then the one of before is paid. Each press is one row, and it stays.
CREATE TABLE get_paid.paid_into_asks (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  -- A wallet of their own, which has signed for it. Null: back into the one that the app gave them.
  wallet text CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  asked_at timestamptz NOT NULL DEFAULT now(),
  counts_at timestamptz NOT NULL DEFAULT now() + interval '1 day',
  ended_at timestamptz,
  how text CHECK (how IN ('counted', 'stopped', 'replaced', 'frozen')),
  CHECK ((ended_at IS NULL) = (how IS NULL))
);
CREATE UNIQUE INDEX paid_into_asks_open ON get_paid.paid_into_asks (user_id) WHERE ended_at IS NULL;
CREATE INDEX paid_into_asks_due ON get_paid.paid_into_asks (counts_at) WHERE ended_at IS NULL;
-- Since when none of their links takes a payment, because they said so.
ALTER TABLE get_paid.people ADD COLUMN paused_at timestamptz;
-- What somebody has to hear, written in the same transaction as what it tells of. `ask`: the change of wallet that it is about.
CREATE TABLE get_paid.notices (
  key text PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paid_into_asked', 'paid_into_counts', 'links_paused')),
  ask uuid UNIQUE REFERENCES get_paid.paid_into_asks (id),
  at timestamptz NOT NULL DEFAULT now(),
  told_at timestamptz
);
CREATE INDEX notices_to_tell ON get_paid.notices (at) WHERE told_at IS NULL;
