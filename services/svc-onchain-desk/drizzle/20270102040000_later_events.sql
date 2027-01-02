-- What came after a block in doubt and counts only for an order that we know: payments, trades and endings. The order may stand in that block, so they are
-- kept until it is told, and counted then. Empty while no block is in doubt.
CREATE TABLE onchain_desk.later_events (
  block_number bigint NOT NULL,
  log_index integer NOT NULL,
  event text NOT NULL,
  PRIMARY KEY (block_number, log_index)
);
