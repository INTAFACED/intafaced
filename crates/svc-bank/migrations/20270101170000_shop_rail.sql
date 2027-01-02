-- What lies ready at the partner that gives shops their rupiah, and what somebody here has to look at.
CREATE TABLE bank.shop_rail (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  balance bigint NOT NULL,
  free bigint NOT NULL,
  low boolean NOT NULL,
  read_ms bigint NOT NULL
);
CREATE TABLE bank.shop_alarms (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  ref text NOT NULL,
  says text NOT NULL,
  at_ms bigint NOT NULL,
  ended_ms bigint CHECK (ended_ms >= at_ms)
);
CREATE UNIQUE INDEX shop_alarms_once ON bank.shop_alarms(kind, ref) WHERE ended_ms IS NULL;
CREATE INDEX shop_alarms_newest ON bank.shop_alarms(at_ms DESC);
COMMENT ON COLUMN bank.shop_rail.free IS 'whole rupiah that no payment under way has set aside';
COMMENT ON COLUMN bank.shop_alarms.ended_ms IS 'null while it still holds: the same thing raises no second alarm until then';
