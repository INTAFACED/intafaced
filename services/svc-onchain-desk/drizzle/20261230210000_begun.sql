-- Orders that somebody confirmed and that need transactions of their own first. It is what they asked for, without a signature, so nothing can be placed from
-- here. `away`: they don't want it any more, so it is never taken afterwards. Each stays until its time is over or the order itself is there.
CREATE TABLE onchain_desk.begun (
  wallet text NOT NULL,
  id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('swap', 'limit', 'repeat', 'stop')),
  sell_token text NOT NULL,
  buy_token text NOT NULL,
  -- Each time.
  sell_units numeric(78, 0) NOT NULL CHECK (sell_units > 0),
  parts integer NOT NULL CHECK (parts > 0),
  every_seconds integer,
  -- As it was typed.
  price text,
  valid_for integer NOT NULL,
  ends_at bigint NOT NULL,
  began_at bigint NOT NULL,
  away boolean NOT NULL DEFAULT false,
  PRIMARY KEY (wallet, id)
);
