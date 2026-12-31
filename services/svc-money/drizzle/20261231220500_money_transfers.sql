-- Another list of theirs names a transaction, and asks what it was for.
CREATE INDEX promises_transfer ON money.promises (seen_tx) WHERE seen_tx IS NOT NULL;
