-- trade.paper_option_* · the paper options book: a paper balance per account, each paper option order's hold and fill,
-- and the paper positions they open.
-- Reversal: 20261205140000_paper_option_book.down.sql
--
-- Paper only. Nothing here is a real balance and nothing here is posted to the ledger: these rows are svc-trade's own
-- practice figures, in the quote asset of the paper contracts. A paper account opens at the owner's starting amount
-- (`TRADE_PAPER_OPTIONS_START_BALANCE`; blank refuses). Buying power is `cash` less the holds of the account's paper
-- orders still open on `trade.orders`: a hold is never stranded by a crash between an order's close and its release,
-- because nothing has to release it.

CREATE TABLE IF NOT EXISTS "trade"."paper_option_accounts" (
  "user_id"        uuid PRIMARY KEY,
  "asset"          text NOT NULL,
  "start_balance"  numeric(38, 18) NOT NULL,
  "cash"           numeric(38, 18) NOT NULL,
  "created_at"     timestamptz NOT NULL DEFAULT now(),
  "updated_at"     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "paper_option_accounts_amounts_ck" CHECK ("start_balance" >= 0 AND "cash" >= 0)
);

CREATE TABLE IF NOT EXISTS "trade"."paper_option_orders" (
  "order_id"     uuid PRIMARY KEY REFERENCES "trade"."orders" ("id"),
  "user_id"      uuid NOT NULL,
  "market_id"    uuid NOT NULL REFERENCES "trade"."markets" ("id"),
  "side"         "trade"."order_side" NOT NULL,
  "price"        numeric(38, 18) NOT NULL,
  "qty"          numeric(38, 18) NOT NULL,
  -- The cost a buy holds from buying power while it is open (limit price × size × contract size); 0 for a sell.
  "hold"         numeric(38, 18) NOT NULL,
  -- Why a resting order has not filled: 'no_quote' (the contract has no quote) or 'not_marketable'.
  "wait_reason"  text,
  "fill_price"   numeric(38, 18),
  "filled_at"    timestamptz,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "paper_option_orders_amounts_ck" CHECK ("price" > 0 AND "qty" > 0 AND "hold" >= 0),
  CONSTRAINT "paper_option_orders_fill_ck" CHECK (("fill_price" IS NULL) = ("filled_at" IS NULL)),
  CONSTRAINT "paper_option_orders_wait_ck" CHECK ("wait_reason" IS NULL OR "wait_reason" IN ('no_quote', 'not_marketable'))
);
CREATE INDEX IF NOT EXISTS "paper_option_orders_user_idx" ON "trade"."paper_option_orders" ("user_id", "market_id");

CREATE TABLE IF NOT EXISTS "trade"."paper_option_positions" (
  "user_id"      uuid NOT NULL,
  "market_id"    uuid NOT NULL REFERENCES "trade"."markets" ("id"),
  -- Contracts held long. A paper sell only closes what is held.
  "qty"          numeric(38, 18) NOT NULL,
  -- What the contracts still held cost, in the quote asset; avg price = cost / (qty × contract size).
  "cost"         numeric(38, 18) NOT NULL,
  "realized"     numeric(38, 18) NOT NULL DEFAULT 0,
  -- At expiry: the underlying's mark it settled against, and when.
  "settle_mark"  numeric(38, 18),
  "settled_at"   timestamptz,
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "market_id"),
  CONSTRAINT "paper_option_positions_amounts_ck" CHECK ("qty" >= 0 AND "cost" >= 0),
  CONSTRAINT "paper_option_positions_settle_ck" CHECK (("settle_mark" IS NULL) = ("settled_at" IS NULL))
);
