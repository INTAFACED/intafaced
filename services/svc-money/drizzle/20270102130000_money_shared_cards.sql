-- Who signed it, where that isn't the wallet that pays: whoever holds a card of its owner. The number is theirs, and the dollars are the wallet's.
ALTER TABLE money.promises ADD COLUMN by text CHECK (by ~ '^0x[0-9a-f]{40}$' AND by <> wallet);
CREATE INDEX promises_by ON money.promises (by, nonce) WHERE by IS NOT NULL;
