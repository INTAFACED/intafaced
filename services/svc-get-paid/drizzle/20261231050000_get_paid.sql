-- People are paid by whoever has their link. Nothing here is a balance: what moved is what the network says.

-- Whoever opened this part of the app, with the wallet the app gave them. `since`: when they first did, which a buyer is shown.
CREATE TABLE get_paid.people (
  user_id uuid PRIMARY KEY,
  handle text,
  wallet text CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  since timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now()
);

-- A group or a channel of a leader. `chat_id` is empty until the leader has let our doorman in.
CREATE TABLE get_paid.groups (
  id uuid PRIMARY KEY,
  given uuid NOT NULL,
  owner uuid NOT NULL,
  chat text NOT NULL CHECK (chat IN ('telegram', 'discord')),
  code text NOT NULL UNIQUE,
  -- Whoever opened `code` in the chat. A group counts only when it is them who lets the doorman in.
  leader_account text,
  chat_id text,
  role_id text,
  title text,
  -- What the doorman can't do there, in words for the leader.
  trouble text,
  checked_at timestamptz,
  link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (given, owner)
);
-- One group has one leader here: otherwise two doormen would throw out each other's members.
CREATE UNIQUE INDEX groups_chat ON get_paid.groups (chat, chat_id) WHERE chat_id IS NOT NULL;
CREATE INDEX groups_leader ON get_paid.groups (chat, leader_account);

CREATE TABLE get_paid.offers (
  id uuid PRIMARY KEY,
  given uuid NOT NULL,
  owner uuid NOT NULL,
  code text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('once', 'invoice', 'member')),
  title text NOT NULL,
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  every text CHECK (every IN ('month', 'week', 'minute')),
  free_days int NOT NULL DEFAULT 0 CHECK (free_days >= 0),
  group_id uuid REFERENCES get_paid.groups (id),
  to_wallet text NOT NULL CHECK (to_wallet ~ '^0x[0-9a-f]{40}$'),
  number text,
  bill_to text,
  lines jsonb,
  due_at timestamptz,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed', 'ended')),
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (given, owner),
  UNIQUE (owner, number),
  CHECK ((kind = 'member') = (every IS NOT NULL)),
  CHECK ((kind = 'invoice') = (number IS NOT NULL AND lines IS NOT NULL AND due_at IS NOT NULL AND bill_to IS NOT NULL))
);
CREATE INDEX offers_owner ON get_paid.offers (owner, created_at DESC);

-- One person and one offer. `buyer` is whose it is: an account, or the hash of a key that only their browser has.
CREATE TABLE get_paid.members (
  id uuid PRIMARY KEY,
  given uuid NOT NULL,
  offer_id uuid NOT NULL REFERENCES get_paid.offers (id),
  buyer text,
  user_id uuid,
  wallet text CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  name text NOT NULL,
  -- Until when it costs nothing, by the network's clock in seconds: free days, or what a leader said somebody has paid elsewhere.
  free_until bigint NOT NULL DEFAULT 0,
  brought boolean NOT NULL DEFAULT false,
  invite text UNIQUE,
  -- The code their chat app is opened with, and who opened it.
  door text NOT NULL UNIQUE,
  account text,
  seat text NOT NULL DEFAULT 'none' CHECK (seat IN ('none', 'asked', 'in', 'out', 'left', 'refused')),
  seat_at bigint,
  -- When it was last their turn, and when the chat itself last said where they are. Only the second one is worth anything when they are charged.
  door_looked_at timestamptz,
  chat_asked_at timestamptz,
  stop_asked_at timestamptz,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((buyer IS NULL) = (wallet IS NULL)),
  CHECK (brought OR buyer IS NOT NULL)
);
CREATE UNIQUE INDEX members_given ON get_paid.members (given, buyer);
CREATE UNIQUE INDEX members_brought ON get_paid.members (offer_id, lower(name)) WHERE brought;
CREATE INDEX members_offer ON get_paid.members (offer_id, created_at DESC);
CREATE INDEX members_user ON get_paid.members (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX members_account ON get_paid.members (account) WHERE account IS NOT NULL;

-- One thing that is paid once. The token takes `nonce` once from `from_wallet`, so whatever is lost or repeated on the way, it can't be paid twice.
CREATE TABLE get_paid.payments (
  id uuid PRIMARY KEY,
  given uuid,
  kind text NOT NULL CHECK (kind IN ('pay', 'back')),
  member_id uuid NOT NULL REFERENCES get_paid.members (id),
  offer_id uuid NOT NULL REFERENCES get_paid.offers (id),
  owner uuid NOT NULL,
  -- Of money that goes back: the payment it came with.
  back_of uuid REFERENCES get_paid.payments (id),
  n int NOT NULL CHECK (n > 0),
  from_wallet text NOT NULL CHECK (from_wallet ~ '^0x[0-9a-f]{40}$'),
  to_wallet text NOT NULL CHECK (to_wallet ~ '^0x[0-9a-f]{40}$'),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  -- What the same number was signed for before the price fell. Whoever has that signature could still use it, and then that is what was paid.
  was_units numeric(38, 0)[] NOT NULL DEFAULT '{}',
  covers_from bigint,
  covers_until bigint,
  -- By the network's clock, in seconds: strictly after the one and strictly before the other.
  valid_after bigint NOT NULL,
  valid_before bigint NOT NULL CHECK (valid_before > valid_after),
  nonce text NOT NULL UNIQUE CHECK (nonce ~ '^0x[0-9a-f]{64}$'),
  request_hash text NOT NULL,
  signature text,
  signed_at timestamptz,
  stop_signature text,
  stop_asked_at timestamptz,
  -- Whoever it was for had been put out before it was paid. We never send it any more, whatever they have in their wallet later.
  dead_at timestamptz,
  -- Since when the wallet has had too little for it.
  short_since bigint,
  -- What the network said last. `seen` can go away again, until `outcome` is written.
  seen text CHECK (seen IN ('paid', 'stopped')),
  seen_units numeric(38, 0),
  seen_at bigint,
  seen_tx text,
  seen_block bigint,
  seen_block_hash text,
  outcome text CHECK (outcome IN ('paid', 'stopped', 'missed')),
  sent_tx text,
  sent_at timestamptz,
  problem text,
  looked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (member_id, kind, n),
  UNIQUE (given, owner),
  CHECK (from_wallet <> to_wallet),
  CHECK ((kind = 'back') = (back_of IS NOT NULL)),
  CHECK (stop_signature IS NULL OR stop_asked_at IS NOT NULL),
  CHECK ((covers_from IS NULL) = (covers_until IS NULL))
);
-- What the watch looks at. A payment for a later month waits outside until its month begins, so members who signed a year don't crowd out new ones.
CREATE INDEX payments_open ON get_paid.payments (valid_after, looked_at) WHERE outcome IS NULL;
CREATE INDEX payments_owner ON get_paid.payments (owner, seen_at DESC);
CREATE INDEX payments_back ON get_paid.payments (back_of) WHERE back_of IS NOT NULL;
CREATE INDEX payments_from ON get_paid.payments (from_wallet) WHERE outcome IS NULL;

-- How far we have read what a chat told our doorman.
CREATE TABLE get_paid.heard (
  chat text PRIMARY KEY,
  after bigint NOT NULL
);
