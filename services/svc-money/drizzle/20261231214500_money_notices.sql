-- What somebody has to hear of their own money. It is written with the thing itself, in one go, and stays here until svc-notify has it.
CREATE TABLE money.notices (
  -- The same thing is told once.
  key text PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('got', 'came_back', 'higher_limit', 'payments_on')),
  -- What came, or the higher limit. Empty: there is none any more.
  units numeric(38, 0) CHECK (units > 0),
  holds_from timestamptz,
  at timestamptz NOT NULL DEFAULT now(),
  told_at timestamptz,
  CHECK ((kind = 'higher_limit') = (holds_from IS NOT NULL)),
  CHECK (kind = 'higher_limit' OR (kind = 'payments_on') = (units IS NULL))
);
CREATE INDEX notices_to_tell ON money.notices (at) WHERE told_at IS NULL;
