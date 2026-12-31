-- From which block on the TEST partner bank looks for what is paid in, once for each chain it has met. Every start looks from there again:
-- what was credited is known by its key, and what arrived while no bank ran is found, also for somebody who never paid in before.
-- `genesis`: the hash of the chain's first block. A TEST chain that started anew has another one, and is read from its beginning.
CREATE TABLE bank.pay_in_since (
    chain_id bigint NOT NULL,
    genesis text NOT NULL,
    first_block bigint NOT NULL CHECK (first_block >= 0),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (chain_id, genesis)
);
