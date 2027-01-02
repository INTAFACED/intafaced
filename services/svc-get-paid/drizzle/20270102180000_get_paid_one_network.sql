-- The network whose dollars stand in this database. Real ones and test ones never share one: the service doesn't start (src/real-money.ts).
CREATE TABLE get_paid.network (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  chain_id integer NOT NULL,
  token text NOT NULL,
  since timestamptz NOT NULL DEFAULT now()
);

-- The same on every row about money. The database writes it down by itself, so no part of the service can forget it.
CREATE FUNCTION get_paid.this_network() RETURNS integer LANGUAGE sql STABLE AS 'SELECT chain_id FROM get_paid.network';
ALTER TABLE get_paid.payments ADD COLUMN chain_id integer;
ALTER TABLE get_paid.payments ALTER COLUMN chain_id SET DEFAULT get_paid.this_network();
ALTER TABLE get_paid.loose ADD COLUMN chain_id integer;
ALTER TABLE get_paid.loose ALTER COLUMN chain_id SET DEFAULT get_paid.this_network();
