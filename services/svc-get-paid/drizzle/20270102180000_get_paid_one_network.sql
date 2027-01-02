-- The network whose dollars stand in this database. Real ones and test ones never share one: the service doesn't start (src/real-money.ts).
CREATE TABLE get_paid.network (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  chain_id integer NOT NULL,
  token text NOT NULL,
  since timestamptz NOT NULL DEFAULT now()
);
