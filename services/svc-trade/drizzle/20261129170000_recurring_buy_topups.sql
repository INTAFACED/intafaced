-- trade.recurring_buy_topups · a top-up of a recurring buy by API (J-copy-bots-otc-19 #6, CB-bots-api-signal-12;
-- src/recurring/recurring-buys.ts topUp). Reversal: 20261129170000_recurring_buy_topups.down.sql
--
-- Nothing here is a balance and nothing moves: a top-up raises what the rule may invest in all (its max_investment) by its
-- amount, once per key. The row and the raise are written in one transaction, so a top-up sent again under its key
-- answers what it did the first time and raises nothing more.

CREATE TABLE IF NOT EXISTS trade.recurring_buy_topups (
  rule_id      text NOT NULL REFERENCES trade.recurring_buy_rules (rule_id),
  client_id    text NOT NULL,
  amount       numeric(38, 18) NOT NULL,
  max_before   numeric(38, 18) NOT NULL,
  max_after    numeric(38, 18) NOT NULL,
  at           timestamptz NOT NULL,
  PRIMARY KEY (rule_id, client_id),
  CONSTRAINT recurring_buy_topups_amount_ck CHECK (amount > 0),
  CONSTRAINT recurring_buy_topups_after_ck CHECK (max_after = max_before + amount)
);
