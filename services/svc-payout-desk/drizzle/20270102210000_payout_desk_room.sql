-- A desk that somebody opened in the app, signed in: one for each account. `firms` knows it by its wallet, as every other.
CREATE TABLE payout_desk.room_desks (
  account_id uuid PRIMARY KEY,
  firm_id uuid NOT NULL UNIQUE REFERENCES payout_desk.firms (id),
  -- What its owner was called when they were last here. The second person reads who asks them.
  handle text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now()
);

-- The second person, by the name that the owner typed. Nobody looks up whether somebody has it. Whoever opens the link signed in under it becomes the one:
-- from then on the account counts, and not the name.
CREATE TABLE payout_desk.room_approvers (
  firm_id uuid PRIMARY KEY REFERENCES payout_desk.room_desks (firm_id),
  handle text NOT NULL CHECK (handle ~ '^[a-z0-9_]{3,32}$'),
  code text NOT NULL UNIQUE,
  account_id uuid,
  wallet text CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  joined_at timestamptz,
  CHECK (num_nulls(account_id, wallet, joined_at) IN (0, 3))
);
CREATE INDEX room_approvers_account ON payout_desk.room_approvers (account_id) WHERE account_id IS NOT NULL;

-- Each time svc-money was asked for the dollars of a version. `said`: null while nobody heard the answer, `yes`, or its no by name. A no is for good, so
-- another try has another number.
CREATE TABLE payout_desk.room_promises (
  payout_id uuid NOT NULL,
  version integer NOT NULL,
  no integer NOT NULL CHECK (no > 0),
  signed_at timestamptz NOT NULL DEFAULT now(),
  said text,
  PRIMARY KEY (payout_id, version, no),
  FOREIGN KEY (payout_id, version) REFERENCES payout_desk.payout_versions (payout_id, version)
);

-- Whose account was frozen after they had signed it, before it went out: only they ever read that. It is withdrawn, and goes on only with a new yes.
ALTER TABLE payout_desk.payouts ADD COLUMN stopped_by text CHECK (stopped_by IN ('firm', 'second'));
