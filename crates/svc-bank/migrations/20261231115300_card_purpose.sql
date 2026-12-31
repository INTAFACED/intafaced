ALTER TABLE bank.cards
  ADD COLUMN purpose text CHECK (length(purpose) BETWEEN 1 AND 48),
  ADD COLUMN only_merchant text CHECK (length(only_merchant) BETWEEN 1 AND 96),
  ADD COLUMN only_category text CHECK (only_category ~ '^[0-9]{4}$');
