-- What the network said somebody had in the last block before a midnight, written down once nothing can take that block back. A network may forget what lay
-- somewhere at an hour that is over; ours for practice does with every start. A statement of that day still needs it. It never changes again.
CREATE TABLE savings.midnights (
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  pool text NOT NULL CHECK (pool ~ '^0x[0-9a-f]{40}$'),
  hash text NOT NULL CHECK (hash ~ '^0x[0-9a-f]{64}$'),
  has numeric(38, 0) NOT NULL CHECK (has >= 0),
  shares numeric(78, 0) NOT NULL CHECK (shares >= 0),
  worth numeric(38, 0) NOT NULL CHECK (worth >= 0),
  PRIMARY KEY (wallet, pool, hash)
);
