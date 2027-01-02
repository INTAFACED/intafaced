-- A wallet can sign one number several times: for several people, amounts and times. The network takes one of them, and whoever has any of them can hand it
-- in. So each one is a line of its own, and the number counts for the dearest that can still go.
ALTER TABLE money.signatures DROP CONSTRAINT signatures_pkey;
ALTER TABLE money.signatures ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE money.signatures ADD CONSTRAINT signatures_pkey PRIMARY KEY (id);
ALTER TABLE money.signatures ADD CONSTRAINT signatures_once UNIQUE NULLS NOT DISTINCT (wallet, nonce, pay_to, units, valid_from, dies_at);
-- Nobody writes it any more: `refunds` says what goes back.
ALTER TABLE money.signatures ALTER COLUMN gives_back SET DEFAULT false;
-- To whom it really went. Empty: it was cancelled, or it was written down before this was.
ALTER TABLE money.signatures ADD COLUMN went_to text;

-- What a wallet sends itself, each try for itself: who is paid, and what whoever asked calls it.
ALTER TABLE money.sends DROP CONSTRAINT sends_pkey;
ALTER TABLE money.sends ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE money.sends ADD CONSTRAINT sends_pkey PRIMARY KEY (id);
-- Empty: it was asked for before this was written down.
ALTER TABLE money.sends ADD COLUMN pay_to text;
ALTER TABLE money.sends ADD COLUMN try text NOT NULL DEFAULT '';
-- No node ever got it. Should the network show it after all, that is what counts.
ALTER TABLE money.sends ADD COLUMN never_at timestamptz;
ALTER TABLE money.sends ADD CONSTRAINT sends_once UNIQUE NULLS NOT DISTINCT (wallet, number, pay_to, units, try);

-- What the token took for a number instead of what was promised under it: to whom, how much and when.
ALTER TABLE money.promises ADD COLUMN other_to text;
ALTER TABLE money.promises ADD COLUMN other_units numeric(38, 0);
ALTER TABLE money.promises ADD COLUMN other_at bigint;
ALTER TABLE money.promises ADD CONSTRAINT promises_other CHECK (
  (other_to IS NULL) = (other_units IS NULL) AND (other_to IS NULL) = (other_at IS NULL) AND (other_to IS NULL OR seen IS NOT DISTINCT FROM 'stopped'));

-- Since when payments go again. What was signed before that isn't promised any more.
ALTER TABLE money.payers ADD COLUMN on_since timestamptz;

-- Money that somebody paid and that goes back to them, said by the shop before the wallet signs it and proven by the payment that brought it. One payment
-- under this number, of no more than this and for no longer, counts for no limit.
CREATE TABLE money.refunds (
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  nonce text NOT NULL CHECK (nonce ~ '^0x[0-9a-f]{64}$'),
  PRIMARY KEY (wallet, nonce),
  user_id uuid NOT NULL,
  pay_to text NOT NULL CHECK (pay_to ~ '^0x[0-9a-f]{40}$'),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  dies_at bigint NOT NULL,
  -- The payment that brought it, by who signed it and with which number, and what it brought.
  came_from text NOT NULL,
  came_nonce text NOT NULL,
  came_units numeric(38, 0) NOT NULL CHECK (units <= came_units),
  -- Nothing can take back any more what it brought.
  sure boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  -- What of it went, for good.
  went numeric(38, 0),
  went_at bigint,
  -- Its number is gone or its time is over, and nothing went back with it.
  over_at timestamptz,
  CHECK ((went IS NULL) = (went_at IS NULL) AND (went IS NULL OR over_at IS NULL))
);
CREATE INDEX refunds_came ON money.refunds (came_from, came_nonce) WHERE over_at IS NULL;
CREATE INDEX refunds_user ON money.refunds (user_id) WHERE over_at IS NULL;
CREATE INDEX refunds_open ON money.refunds (dies_at) WHERE over_at IS NULL AND (went IS NULL OR NOT sure);
-- What was promised as a refund before had been held against the payment that it gives back.
INSERT INTO money.refunds (wallet, nonce, user_id, pay_to, units, dies_at, came_from, came_nonce, came_units, sure, at, went, went_at)
SELECT p.wallet, p.nonce, p.user_id, p.pay_to, (SELECT max(one) FROM unnest(p.signed) one), p.dies_at, paid.wallet, paid.nonce, paid.seen_units, true, p.taken_at,
  CASE WHEN p.ended = 'final' THEN p.seen_units END, CASE WHEN p.ended = 'final' THEN p.seen_at END
FROM money.promises p JOIN money.promises paid ON paid.room = p.room AND paid.key = p.refunds
WHERE (p.ended IS NULL OR p.ended = 'final') AND paid.ended = 'final' AND paid.wallet = p.pay_to AND paid.pay_to = p.wallet
  AND (SELECT max(one) FROM unnest(p.signed) one) <= paid.seen_units;
