SET LOCAL search_path TO strategy_lab;

-- How far buyers and sellers stood apart at the first look of a day, for everybody. Looked at anew for each question, the same idea came out
-- a few cents different a minute later, and counted as one more try.
CREATE TABLE spreads_seen (
  network text NOT NULL,
  coin text NOT NULL,
  day date NOT NULL,
  bps numeric(20, 8) NOT NULL CHECK (bps >= 0),
  PRIMARY KEY (network, coin, day)
);
