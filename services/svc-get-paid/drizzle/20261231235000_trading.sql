-- What a leader shows of their trading. The figures are svc-trader-record's, read from the exchange's public lists, and `shown` is what stands on their page.
CREATE TABLE get_paid.trading (
  user_id uuid PRIMARY KEY,
  -- It signed that it is theirs, so it stands with nobody else at the same time.
  address text NOT NULL UNIQUE CHECK (address ~ '^0x[0-9a-f]{40}$'),
  -- Written down before anything is asked: the same question again gives the same record. A new one for each reading.
  request_key text,
  asked_id uuid,
  asked_key text,
  shown_id uuid,
  shown_key text,
  shown jsonb,
  -- Why there is nothing new to show. Null: it is being read, or it was read.
  says text,
  minutes_left int,
  look_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((asked_id IS NULL) = (asked_key IS NULL)),
  CHECK ((shown_id IS NULL) = (shown_key IS NULL) AND (shown_id IS NULL) = (shown IS NULL))
);
CREATE INDEX trading_look ON get_paid.trading (look_at);
-- Read for somebody who shows it no more, or shows a newer one. It is deleted there too.
CREATE TABLE get_paid.trading_over (
  id uuid PRIMARY KEY,
  delete_key text NOT NULL,
  look_at timestamptz NOT NULL DEFAULT now()
);
