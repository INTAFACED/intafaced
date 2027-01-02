-- Whether a transfer is no buyer's: the app brought it there, or its owner did. Null: nobody has said yet, and then it stands nowhere.
ALTER TABLE get_paid.loose ADD COLUMN own boolean;
CREATE INDEX loose_unsorted ON get_paid.loose (at DESC) WHERE own IS NULL;
