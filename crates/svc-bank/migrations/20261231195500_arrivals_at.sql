-- When it was seen, for the person's own list. One from before this column says when the column came, which is the same day.
ALTER TABLE bank.arrivals ADD COLUMN seen_at timestamptz NOT NULL DEFAULT now();
