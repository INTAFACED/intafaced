-- An unanswered request may already count against today's spending.
-- The move consumes its attempt atomically. Otherwise the worker can return it.
CREATE TABLE bank.daily_attempts (
    key text PRIMARY KEY,
    attempt bigint GENERATED ALWAYS AS IDENTITY,
    user_id text NOT NULL,
    tries bigint NOT NULL CHECK (tries BETWEEN 0 AND 4294967295),
    amount numeric(38,18) NOT NULL CHECK (amount > 0),
    returning_amount boolean NOT NULL DEFAULT false,
    retry_at timestamptz NOT NULL DEFAULT now() + interval '1 minute'
);
CREATE INDEX daily_attempts_due ON bank.daily_attempts(retry_at);
