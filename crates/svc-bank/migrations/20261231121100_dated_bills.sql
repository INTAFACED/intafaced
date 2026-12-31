CREATE TABLE bank.dated_bills (
    id uuid PRIMARY KEY,
    user_id text NOT NULL,
    label text NOT NULL,
    amount numeric(38,18) NOT NULL CHECK (amount>0),
    due_at timestamptz NOT NULL,
    stage text NOT NULL CHECK (stage IN ('waiting','reserved','cancelling','paid','cancelled')),
    receipt text,
    retry_at timestamptz NOT NULL,
    CHECK ((stage = 'paid') = (receipt IS NOT NULL))
);
COMMENT ON COLUMN bank.dated_bills.amount IS 'money: an INSTRUCTION to reserve in Spending and send to the practice biller on the due date';
CREATE INDEX dated_bills_due ON bank.dated_bills(retry_at,id) WHERE stage IN ('waiting','reserved','cancelling');
CREATE INDEX dated_bills_user ON bank.dated_bills(user_id,due_at);
