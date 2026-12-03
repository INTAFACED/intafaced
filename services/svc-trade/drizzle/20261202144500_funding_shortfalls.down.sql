-- intafaced:destructive — reversal of 20261202144500_funding_shortfalls.sql
DROP INDEX IF EXISTS "trade"."funding_shortfalls_market_idx";
DROP TABLE IF EXISTS "trade"."funding_shortfalls";
