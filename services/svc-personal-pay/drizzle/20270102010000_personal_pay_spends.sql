-- A payment out of somebody's own wallet to a partner who makes it: a shop, a bill, a card. The dollars wait in our contract until the partner says that it is
-- made, or come back to the same wallet. A service of ours offers it under an id of its own, and only the person's signature lets anything leave.
CREATE TABLE personal_pay.spends (
  id uuid PRIMARY KEY,
  owner uuid NOT NULL,
  way text NOT NULL,
  payee text NOT NULL,
  title text NOT NULL,
  partner text NOT NULL CHECK (partner ~ '^0x[0-9a-f]{40}$'),
  guard text NOT NULL CHECK (guard ~ '^0x[0-9a-f]{40}$'),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  ours numeric(38, 0) NOT NULL CHECK (ours >= 0 AND ours < units),
  -- All that they said yes to. Its hash is in the number they sign.
  agreed text NOT NULL,
  sign_within int NOT NULL,
  open_for int NOT NULL CHECK (open_for >= 0),
  -- Seconds of the network's clock. Nothing of it can go in later than that.
  last_moment bigint,
  request_hash text NOT NULL,
  -- The one wallet that can sign it, where the service that offered it said so.
  only_wallet text CHECK (only_wallet ~ '^0x[0-9a-f]{40}$'),
  -- From here on it is theirs alone: it is fixed when they first look at it, or at once where `only_wallet` is known. `until` is 0 where nothing waits.
  from_wallet text CHECK (from_wallet ~ '^0x[0-9a-f]{40}$' AND from_wallet = coalesce(only_wallet, from_wallet)),
  spend_id text UNIQUE CHECK (spend_id ~ '^0x[0-9a-f]{64}$'),
  put_in_before bigint,
  until bigint,
  proof text NOT NULL DEFAULT '0x',
  -- As in a payment.
  signature text,
  asked_signature text,
  take_no bigint,
  is_signed boolean NOT NULL GENERATED ALWAYS AS (signature IS NOT NULL OR asked_signature IS NOT NULL) STORED,
  said_no text,
  signed_at timestamptz,
  promised_at timestamptz,
  held_at timestamptz,
  -- The partner's first word, with their signature.
  said text CHECK (said IN ('made', 'not_made')),
  said_signature text,
  seen text CHECK (seen IN ('held', 'paid', 'returned')),
  seen_tx text,
  seen_block bigint,
  seen_block_hash text,
  outcome text CHECK (outcome IN ('paid', 'returned', 'missed')),
  sent_tx text,
  before_tx text,
  sent_at timestamptz,
  problem text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((spend_id IS NULL) = (from_wallet IS NULL) AND (spend_id IS NULL) = (put_in_before IS NULL) AND (spend_id IS NULL) = (until IS NULL)),
  CHECK (NOT is_signed OR spend_id IS NOT NULL),
  CHECK (put_in_before <= last_moment),
  CHECK ((said IS NULL) = (said_signature IS NULL)),
  CHECK (asked_signature IS NULL OR (signature IS NULL AND take_no IS NOT NULL))
);
CREATE INDEX spends_open ON personal_pay.spends (created_at) WHERE outcome IS NULL AND spend_id IS NOT NULL;
CREATE INDEX spends_owner ON personal_pay.spends (owner, created_at DESC);
CREATE INDEX spends_asked ON personal_pay.spends (take_no) WHERE asked_signature IS NOT NULL;
CREATE TRIGGER spends_need_a_yes BEFORE UPDATE OF signature ON personal_pay.spends
  FOR EACH ROW WHEN (OLD.signature IS NULL AND NEW.signature IS NOT NULL AND NEW.promised_at IS NULL) EXECUTE FUNCTION personal_pay.needs_a_yes();

-- What came back of one that was paid. Each number follows from how much came back before, so one at a time.
CREATE TABLE personal_pay.spend_refunds (
  id uuid PRIMARY KEY,
  spend uuid NOT NULL REFERENCES personal_pay.spends (id),
  before numeric(38, 0) NOT NULL CHECK (before >= 0),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  refund_id text NOT NULL CHECK (refund_id ~ '^0x[0-9a-f]{64}$'),
  valid_before bigint NOT NULL,
  signature text,
  signed_at timestamptz,
  seen text CHECK (seen = 'arrived'),
  seen_tx text,
  seen_block bigint,
  seen_block_hash text,
  outcome text CHECK (outcome IN ('arrived', 'missed')),
  sent_tx text,
  before_tx text,
  sent_at timestamptz,
  problem text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Two that could both go would be signed for the same number.
CREATE UNIQUE INDEX spend_refunds_one ON personal_pay.spend_refunds (spend) WHERE outcome IS NULL;
CREATE INDEX spend_refunds_of ON personal_pay.spend_refunds (spend, created_at);
