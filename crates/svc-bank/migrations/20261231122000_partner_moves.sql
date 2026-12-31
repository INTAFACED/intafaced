-- intafaced:destructive It removes nothing. The word TRUNCATE is in the trigger that refuses one.
-- What the TEST partner bank holds, as the moves that made it: a balance is their sum. No row is ever changed or removed.
-- `seq` has no gap. Whoever writes the next one must have read all before it, so two processes never decide on two different books.
CREATE TABLE bank.partner_moves (
    seq bigint PRIMARY KEY CHECK (seq > 0),
    key text UNIQUE NOT NULL,
    id text UNIQUE NOT NULL,
    kind text NOT NULL CHECK (kind IN ('move', 'payment', 'pay_in', 'fund', 'purchase', 'return', 'open')),
    from_user text NOT NULL,
    from_space text,
    to_user text NOT NULL,
    to_space text,
    asset text NOT NULL,
    amount numeric(38, 18) NOT NULL CHECK (amount > 0 OR (kind = 'open' AND amount = 0)),
    moved_at_ms bigint NOT NULL,
    detail text,
    recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION bank.partner_moves_stay() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'bank.partner_moves only grows';
END
$$;
CREATE TRIGGER partner_moves_stay BEFORE UPDATE OR DELETE ON bank.partner_moves
    FOR EACH ROW EXECUTE FUNCTION bank.partner_moves_stay();
CREATE TRIGGER partner_moves_no_truncate BEFORE TRUNCATE ON bank.partner_moves
    FOR EACH STATEMENT EXECUTE FUNCTION bank.partner_moves_stay();
