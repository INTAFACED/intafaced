-- A web shop that asks for money in its seller's name. Of its key only the hash is kept. `hook_key` signs what we send it and opens nothing here.
CREATE TABLE get_paid.shops (
  id uuid PRIMARY KEY,
  given uuid NOT NULL,
  owner uuid NOT NULL,
  name text NOT NULL,
  site text NOT NULL,
  hook text,
  to_wallet text NOT NULL CHECK (to_wallet ~ '^0x[0-9a-f]{40}$'),
  key_hash text NOT NULL UNIQUE,
  hook_key text NOT NULL,
  request_hash text NOT NULL,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (given, owner)
);
CREATE INDEX shops_owner ON get_paid.shops (owner, created_at DESC);

-- The shop's own number of a sale. What became of the sale is never written here as a fact: `said` is what we told the shop last, so that we know when
-- there is something new to tell.
CREATE TABLE get_paid.shop_orders (
  offer_id uuid PRIMARY KEY REFERENCES get_paid.offers (id),
  shop_id uuid NOT NULL REFERENCES get_paid.shops (id),
  ref text NOT NULL,
  back text,
  request_hash text NOT NULL,
  version int NOT NULL DEFAULT 0,
  said text,
  said_at timestamptz NOT NULL DEFAULT now(),
  -- Nothing about it can change by itself any more.
  quiet boolean NOT NULL DEFAULT false,
  looked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, ref)
);
CREATE INDEX shop_orders_open ON get_paid.shop_orders (looked_at) WHERE NOT quiet;

CREATE TABLE get_paid.shop_messages (
  id uuid PRIMARY KEY,
  offer_id uuid NOT NULL REFERENCES get_paid.shop_orders (offer_id),
  body text NOT NULL,
  tries int NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  heard_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shop_messages_open ON get_paid.shop_messages (next_at) WHERE heard_at IS NULL;
CREATE INDEX shop_messages_order ON get_paid.shop_messages (offer_id);

CREATE INDEX payments_offer ON get_paid.payments (offer_id);
