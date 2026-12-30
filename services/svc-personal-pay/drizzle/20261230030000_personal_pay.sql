-- People pay each other from their own wallets. Nothing here is a balance: what moved is what the network says.
CREATE SCHEMA IF NOT EXISTS personal_pay;

-- Whoever opened this part of the app, with the wallet the app gave them and what they are called now. A person is `user_id`, never a name.
CREATE TABLE personal_pay.people (
  user_id uuid PRIMARY KEY,
  -- Empty when somebody else has their old name and we haven't seen their new one.
  handle text,
  wallet text CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX people_handle ON personal_pay.people (lower(handle));
CREATE INDEX people_wallet ON personal_pay.people (wallet);

-- Whom this person last paid under a name. That is how they are told that it means somebody else now, or that the person has a new one.
CREATE TABLE personal_pay.known_names (
  payer uuid NOT NULL,
  name text NOT NULL CHECK (name = lower(name)),
  person uuid NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (payer, name)
);

-- `person` doesn't want `asker` to ask them for money again.
CREATE TABLE personal_pay.not_wanted (
  person uuid NOT NULL,
  asker uuid NOT NULL,
  PRIMARY KEY (person, asker)
);

CREATE TABLE personal_pay.bills (
  id uuid PRIMARY KEY,
  owner uuid NOT NULL,
  title text NOT NULL,
  total numeric(38, 0) NOT NULL CHECK (total > 0),
  own numeric(38, 0) NOT NULL CHECK (own >= 0 AND own <= total),
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bills_owner ON personal_pay.bills (owner, created_at DESC);

CREATE TABLE personal_pay.repeats (
  id uuid PRIMARY KEY,
  owner uuid NOT NULL,
  every text NOT NULL CHECK (every IN ('day', 'week', 'month')),
  times int NOT NULL CHECK (times BETWEEN 2 AND 12),
  request_hash text NOT NULL,
  stop_asked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX repeats_owner ON personal_pay.repeats (owner, created_at DESC);

-- One thing that is paid once. The token takes `nonce` once from `from_wallet`, so whatever is lost or repeated on the way, it can't be paid twice.
-- Both wallets are written down when it is made: nothing that happens to a name later can turn it into a payment to somebody else.
CREATE TABLE personal_pay.payments (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('send', 'ask', 'share', 'repeat')),
  creator uuid NOT NULL,
  from_user uuid NOT NULL,
  to_user uuid NOT NULL,
  from_wallet text NOT NULL CHECK (from_wallet ~ '^0x[0-9a-f]{40}$'),
  to_wallet text NOT NULL CHECK (to_wallet ~ '^0x[0-9a-f]{40}$'),
  from_handle text NOT NULL,
  to_handle text NOT NULL,
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  note text NOT NULL,
  bill_id uuid REFERENCES personal_pay.bills (id),
  repeat_id uuid REFERENCES personal_pay.repeats (id),
  -- In a bill or a repeat, the first is 1.
  place int,
  -- By the network's clock, in seconds: strictly after the one and strictly before the other.
  valid_after bigint NOT NULL,
  valid_before bigint NOT NULL CHECK (valid_before > valid_after),
  nonce text NOT NULL UNIQUE CHECK (nonce ~ '^0x[0-9a-f]{64}$'),
  request_hash text NOT NULL,
  signature text,
  signed_at timestamptz,
  stop_signature text,
  stop_asked_at timestamptz,
  reminders int NOT NULL DEFAULT 0,
  reminded_at timestamptz,
  -- What the network said last. `seen` can go away again, until `outcome` is written.
  seen text CHECK (seen IN ('paid', 'stopped')),
  seen_tx text,
  seen_block bigint,
  seen_block_hash text,
  outcome text CHECK (outcome IN ('paid', 'stopped', 'missed', 'declined', 'withdrawn')),
  -- What we sent last for it, written down before it goes out.
  sent_tx text,
  sent_at timestamptz,
  problem text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (repeat_id, place),
  CHECK (from_user <> to_user AND from_wallet <> to_wallet),
  CHECK ((stop_signature IS NULL) OR (stop_asked_at IS NOT NULL)),
  CHECK (outcome NOT IN ('declined', 'withdrawn') OR signature IS NULL)
);
CREATE INDEX payments_open ON personal_pay.payments (created_at) WHERE outcome IS NULL;
CREATE INDEX payments_from ON personal_pay.payments (from_user, created_at DESC);
CREATE INDEX payments_to ON personal_pay.payments (to_user, created_at DESC);
CREATE INDEX payments_bill ON personal_pay.payments (bill_id) WHERE bill_id IS NOT NULL;

-- Money that waits in the contract for whoever has the link. We know the address of the link's key and never the key.
CREATE TABLE personal_pay.links (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  owner uuid NOT NULL,
  owner_handle text NOT NULL,
  from_wallet text NOT NULL CHECK (from_wallet ~ '^0x[0-9a-f]{40}$'),
  claim_key text NOT NULL UNIQUE CHECK (claim_key ~ '^0x[0-9a-f]{40}$'),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  note text NOT NULL,
  link_id text NOT NULL UNIQUE CHECK (link_id ~ '^0x[0-9a-f]{64}$'),
  expires bigint NOT NULL,
  put_in_before bigint NOT NULL CHECK (put_in_before <= expires),
  request_hash text NOT NULL,
  signature text,
  signed_at timestamptz,
  -- Whoever was first with the link's key. One: whoever comes second is told so.
  collect_to text,
  collect_signature text,
  back_signature text,
  seen text CHECK (seen IN ('open', 'collected', 'returned')),
  seen_to text,
  seen_tx text,
  seen_block bigint,
  seen_block_hash text,
  outcome text CHECK (outcome IN ('collected', 'returned', 'missed')),
  sent_tx text,
  sent_at timestamptz,
  problem text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((collect_to IS NULL) = (collect_signature IS NULL)),
  CHECK (collect_signature IS NULL OR back_signature IS NULL)
);
CREATE INDEX links_open ON personal_pay.links (created_at) WHERE outcome IS NULL;
CREATE INDEX links_owner ON personal_pay.links (owner, created_at DESC);
CREATE INDEX links_seen_to ON personal_pay.links (seen_to) WHERE seen_to IS NOT NULL;
