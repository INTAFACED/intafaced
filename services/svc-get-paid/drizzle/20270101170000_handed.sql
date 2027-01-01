-- What we handed to the network in our own name, and which payment each was for. All of it stands in one line there. So one that offers too little is found
-- again after a start as well, and gives its place to the same payment with a higher fee. Written down before it goes out, and gone once its place is used
-- for good.
CREATE TABLE get_paid.handed (
  tx text PRIMARY KEY CHECK (tx ~ '^0x[0-9a-f]{64}$'),
  relayer text NOT NULL CHECK (relayer ~ '^0x[0-9a-f]{40}$'),
  nonce bigint NOT NULL CHECK (nonce >= 0),
  what text NOT NULL,
  -- When a round of ours last asked about it. One that nobody asks about any more is no use to anybody, and only holds up what stands behind it.
  asked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX handed_line ON get_paid.handed (relayer, nonce);
