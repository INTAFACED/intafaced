-- A near forced close is told again when it gets much nearer. `step`: how near it was when it was last told (1 under 10%, 2 under 5%, 3 under 2%).
ALTER TABLE trade.user_venue_urgent_marks ADD COLUMN IF NOT EXISTS step smallint NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 3);
