-- intafaced:destructive what was read of public data and worked out from it, all of which is read and worked out anew with one press
-- A trader on many markets is read in rounds, and those behind them go in between.
ALTER TABLE follow.looks ADD COLUMN rounds integer NOT NULL DEFAULT 0;
-- What was read before says neither whether it is a vault nor when a position was looked at, and an answer worked out from it could sound surer than it
-- was. The looks stay in the list, and whoever opens one is told to ask again.
DELETE FROM follow.first_readings;
DELETE FROM follow.readings;
UPDATE follow.looks SET state = 'failed', answer = NULL, so_far = NULL, why = 'This is worked out more carefully now. Ask again to see it.' WHERE state = 'ready';
UPDATE follow.looks SET quick = false WHERE state = 'reading';
