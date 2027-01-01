-- Up to when this one keeps its trader's place among those that are read at the same time. A copy that rests keeps it, because it can go on at any
-- moment; one that is over gives it back (src/follows.ts).
ALTER TABLE follow.follows ADD COLUMN place_until timestamptz NOT NULL DEFAULT now() + interval '1 day';
