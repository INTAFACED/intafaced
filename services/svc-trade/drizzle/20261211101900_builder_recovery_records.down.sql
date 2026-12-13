-- intafaced:destructive — reversal of 20261211101900_builder_recovery_records.sql. The recovery record history goes with it;
-- nothing else reads it and it records no money.
DROP TABLE IF EXISTS trade.builder_recovery_records;
