-- More is known by now about where a transfer came from, so what counted as from outside is asked about once more. Until then it stands nowhere.
UPDATE get_paid.loose SET own = NULL WHERE own = false;
CREATE INDEX loose_outside ON get_paid.loose (from_wallet) WHERE own = false;
