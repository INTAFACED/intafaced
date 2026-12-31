-- Another list of theirs names a transfer, and asks what it was for.
CREATE INDEX promises_transfer ON money.promises (seen_tx, seen_log) WHERE seen_tx IS NOT NULL;
