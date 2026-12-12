-- Reverse 20261213030000_help_answers_drawn.sql
-- Version rows are immutable (0008) and stay. A head may not move back to an older revision in place,
-- so each answer's head is removed and written again at version 1.
DELETE FROM "support"."kb_articles"
WHERE "revision" = 2
  AND "id" IN ('kb-test-money', 'kb-deposit-trading', 'kb-withdraw', 'kb-liquidation-price', 'kb-close-position', 'kb-funding', 'kb-no-seed-phrase', 'kb-two-factor', 'kb-official-addresses', 'kb-money-mule', 'kb-order-fees');

INSERT INTO "support"."kb_articles" ("id", "title_key", "body_key", "revision", "published")
SELECT "id", "title_key", "body_key", 1, true
FROM "support"."kb_article_versions"
WHERE "version" = 1
  AND "id" IN ('kb-test-money', 'kb-deposit-trading', 'kb-withdraw', 'kb-liquidation-price', 'kb-close-position', 'kb-funding', 'kb-no-seed-phrase', 'kb-two-factor', 'kb-official-addresses', 'kb-money-mule', 'kb-order-fees')
ON CONFLICT ("id") DO NOTHING;
