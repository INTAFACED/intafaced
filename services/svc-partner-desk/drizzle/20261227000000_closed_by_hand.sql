-- In practice, where the money isn't real, a leader can close the day so far instead of waiting for the night: see `closeByHand`. Such a
-- statement ends at the moment of the press, in the middle of its UTC day, and holds until the whole day is closed.
ALTER TABLE partner_desk.statements
  ADD COLUMN by_hand boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT statements_part_of_a_day
    CHECK (to_ms % 86400000 = 0 OR (by_hand AND from_ms % 86400000 = 0 AND to_ms - from_ms BETWEEN 1 AND 86399999));
-- Once for each desk and UTC day, whoever asks and however often: nobody can cut a day into minutes and read a single trade out of it.
CREATE UNIQUE INDEX statements_one_by_hand ON partner_desk.statements (desk_id, from_ms) WHERE to_ms % 86400000 <> 0 AND version = 1;
