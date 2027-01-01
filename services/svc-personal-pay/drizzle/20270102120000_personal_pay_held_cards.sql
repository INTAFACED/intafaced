-- Cards beside the everyday one: for one purchase, and later shared with somebody. The contract says what a card may do and whether it is over. Here stands
-- what it is called, and what its owner has signed for the network.
CREATE TABLE personal_pay.held_cards (
  id text PRIMARY KEY CHECK (id ~ '^0x[0-9a-f]{64}$'),
  guard text NOT NULL CHECK (guard ~ '^0x[0-9a-f]{40}$'),
  owner uuid NOT NULL,
  owner_wallet text NOT NULL CHECK (owner_wallet ~ '^0x[0-9a-f]{40}$'),
  -- Who pays with it. The owner: for one purchase.
  holder uuid NOT NULL,
  holder_wallet text NOT NULL CHECK (holder_wallet ~ '^0x[0-9a-f]{40}$'),
  slot text NOT NULL,
  name text NOT NULL,
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  deadline bigint NOT NULL,
  request_hash text NOT NULL,
  make_call text NOT NULL,
  -- From here on it pays nothing any more, whatever the network still says.
  end_asked_at timestamptz,
  end_call text,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Nothing of it is left to bring to the network.
  settled boolean NOT NULL DEFAULT false,
  -- It never got there, and can't any more.
  missed boolean NOT NULL DEFAULT false,
  sent_at timestamptz,
  sent_tx text,
  before_tx text,
  CHECK ((end_asked_at IS NULL) = (end_call IS NULL))
);
CREATE INDEX held_cards_owner ON personal_pay.held_cards (owner, created_at DESC);
CREATE INDEX held_cards_due ON personal_pay.held_cards (guard, sent_at NULLS FIRST) WHERE NOT settled;

-- The card that a payment is made with. Null: none, or the everyday one.
ALTER TABLE personal_pay.spends ADD COLUMN card text REFERENCES personal_pay.held_cards (id);
CREATE INDEX spends_card ON personal_pay.spends (card, created_at DESC) WHERE card IS NOT NULL;
