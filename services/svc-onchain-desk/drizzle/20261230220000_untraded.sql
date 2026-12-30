-- intafaced:destructive only an index goes, whose question nobody asks any more; the new one takes its place
-- A final block is past its time, and the contract said that nothing of it traded. Only then is nothing asked about it any more, whatever we did about it
-- before: one that CoW dropped or turned down can still trade until its time is over, and the report of that may never reach us.
ALTER TABLE onchain_desk.signed_orders ADD COLUMN untraded boolean NOT NULL DEFAULT false;
CREATE INDEX signed_orders_looked_after ON onchain_desk.signed_orders (next_try_at) WHERE NOT untraded;
DROP INDEX onchain_desk.signed_orders_due;
