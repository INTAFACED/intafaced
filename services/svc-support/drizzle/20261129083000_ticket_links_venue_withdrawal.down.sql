-- Reverse 20261129083000_ticket_links_venue_withdrawal.sql
-- intafaced:destructive links to venue withdrawals (a key that is not a uuid) are dropped; links to svc-pay's uuids stay.

ALTER TABLE "support"."ticket_links" DROP CONSTRAINT IF EXISTS "ticket_links_record_id_len";
ALTER TABLE "support"."ticket_links" DISABLE TRIGGER "ticket_links_append_only";
DELETE FROM "support"."ticket_links" WHERE "record_id" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
ALTER TABLE "support"."ticket_links" ENABLE TRIGGER "ticket_links_append_only";
ALTER TABLE "support"."ticket_links" ALTER COLUMN "record_id" TYPE uuid USING "record_id"::uuid;
