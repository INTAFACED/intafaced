-- A higher limit no longer begins by the clock alone: once its day is over somebody has to have said that nothing stopped the account since it was asked for,
-- and only then it is written into `day_units`. Those whose day is over hold already.
UPDATE money.payers SET day_units = next_units, next_units = NULL, next_from = NULL WHERE next_from <= now();
-- From before there was a limit for everybody. Each of these is held to that one today, and would become a raise that nobody asked for.
UPDATE money.payers SET day_units = NULL WHERE day_units > 1000000000;
UPDATE money.payers SET next_units = NULL, next_from = NULL WHERE next_units > 1000000000;
CREATE INDEX payers_raises ON money.payers (next_from) WHERE next_from IS NOT NULL;
