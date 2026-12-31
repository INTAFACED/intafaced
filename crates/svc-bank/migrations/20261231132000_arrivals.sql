CREATE TABLE bank.receiving_accounts (
    user_id text PRIMARY KEY, owner uuid UNIQUE NOT NULL, account text UNIQUE, reference text UNIQUE,
    last_seq bigint NOT NULL DEFAULT 0, retry_ms bigint NOT NULL DEFAULT 0,
    CHECK ((account IS NULL) = (reference IS NULL))
);
CREATE TABLE bank.arrivals (
    bank_id text PRIMARY KEY, user_id text NOT NULL REFERENCES bank.receiving_accounts(user_id),
    seq bigint NOT NULL UNIQUE, cents bigint NOT NULL CHECK(cents > 0),
    stage text NOT NULL CHECK(stage IN ('credited','missing','different','recalled','review'))
);
CREATE INDEX arrivals_user ON bank.arrivals(user_id,seq DESC);
COMMENT ON COLUMN bank.arrivals.cents IS 'money: test bank statement in USDC cents, one immutable amount per bank reference';
