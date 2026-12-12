-- Reverse 20261213020000_help_topics.sql
-- Version rows are immutable (0008) and stay, so the topics they name stay too, retired: readers stop seeing them.
DELETE FROM "support"."kb_articles"
WHERE "id" IN ('kb-test-money', 'kb-beta-guide', 'kb-deposit-trading', 'kb-withdraw', 'kb-liquidation-price', 'kb-close-position', 'kb-funding', 'kb-no-seed-phrase', 'kb-wallet-backup', 'kb-connect-wallet', 'kb-two-factor', 'kb-new-device', 'kb-official-addresses', 'kb-money-mule', 'kb-order-fees', 'kb-levels-limits');

UPDATE "support"."kb_sections" SET "retired" = true, "updated_at" = now() WHERE "updated_by" = 'system:migration';
UPDATE "support"."kb_categories" SET "retired" = true, "updated_at" = now() WHERE "updated_by" = 'system:migration';
