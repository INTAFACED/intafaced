-- `unwatched`: nobody could look at an account with an open trade for a while. It is told once, under the symbol '*', until a look works again.
ALTER TABLE trade.user_venue_urgent_marks DROP CONSTRAINT IF EXISTS user_venue_urgent_marks_danger_check;
ALTER TABLE trade.user_venue_urgent_marks
  ADD CONSTRAINT user_venue_urgent_marks_danger_check CHECK (danger IN ('forced_close', 'unprotected', 'unwatched'));
