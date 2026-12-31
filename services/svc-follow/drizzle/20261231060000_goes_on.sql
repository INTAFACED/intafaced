-- When the first reading of a look began. One that is stopped in the middle goes on with the same span of time, so what was read already still fits.
ALTER TABLE follow.looks ADD COLUMN begun_at timestamptz;
