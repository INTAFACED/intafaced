-- So much of a payment comes out of its person's savings, in the same transaction that pays. The wallet needs only the rest. Null: it pays all of it.
ALTER TABLE money.promises ADD COLUMN beside numeric(38, 0) CHECK (beside > 0 AND beside <= units);
