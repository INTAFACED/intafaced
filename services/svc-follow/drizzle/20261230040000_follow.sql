-- Whose past somebody looked at is their private matter: every row about a trader belongs to one person, and no row tells that another
-- person asked for the same one. Only the past prices are everybody's.

CREATE TABLE follow.looks (
  id uuid PRIMARY KEY,
  person uuid NOT NULL,
  address text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  -- As they were asked for, with every value filled in.
  terms jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('reading', 'ready', 'failed')),
  percent smallint NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  why text,
  answer jsonb,
  tries smallint NOT NULL DEFAULT 0,
  -- Everything it needs has been read already, so it doesn't wait behind those that have to be read.
  quick boolean NOT NULL DEFAULT false,
  asked_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CHECK ((state = 'ready') = (answer IS NOT NULL)),
  CHECK ((state = 'failed') = (why IS NOT NULL))
);
CREATE INDEX looks_of_person ON follow.looks (person, asked_at DESC);
CREATE INDEX looks_waiting ON follow.looks (asked_at) WHERE state = 'reading';

-- What was read of a trader for one person, so that another question about them is answered at once.
CREATE TABLE follow.readings (
  person uuid NOT NULL,
  address text NOT NULL,
  from_ms bigint NOT NULL,
  until_ms bigint NOT NULL,
  read_at timestamptz NOT NULL,
  reading text NOT NULL,
  PRIMARY KEY (person, address)
);

-- Closed bars never change. One row holds one unbroken stretch.
CREATE TABLE follow.bars (
  coin text NOT NULL,
  bar text NOT NULL,
  from_ms bigint NOT NULL,
  until_ms bigint NOT NULL CHECK (until_ms > from_ms),
  rows text NOT NULL,
  PRIMARY KEY (coin, bar)
);
