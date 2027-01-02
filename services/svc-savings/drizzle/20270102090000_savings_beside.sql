-- What of somebody's savings a payment they have said yes to takes itself, in the same transaction that pays. It stays in the pool until then, and nothing else
-- may take it. Each person has at most one. It is over when the dollars have taken the payment's number, or with its last second, both by the network.
CREATE TABLE savings.beside (
  user_id uuid PRIMARY KEY REFERENCES savings.people (user_id),
  pays text NOT NULL CHECK (pays ~ '^0x[0-9a-f]{64}$'),
  units numeric(38, 0) NOT NULL CHECK (units > 0),
  dies_at bigint NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
