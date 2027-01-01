-- Dollars that a contract of ours sent back to the wallet they came from, by the promise they were paid with. Each transfer stands here once.
CREATE TABLE money.came_back (
  room text NOT NULL,
  key text NOT NULL,
  tx text NOT NULL,
  log integer NOT NULL,
  units numeric(78, 0) NOT NULL CHECK (units > 0),
  at bigint NOT NULL,
  -- Nothing can take it back any more. Until then it is read again.
  sure boolean NOT NULL,
  PRIMARY KEY (tx, log),
  FOREIGN KEY (room, key) REFERENCES money.promises (room, key)
);
CREATE INDEX came_back_of ON money.came_back (room, key);
