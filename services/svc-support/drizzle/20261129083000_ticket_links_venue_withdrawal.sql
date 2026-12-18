-- svc-support · a link's record id holds a venue withdrawal's key too (J-support-public-20 #1 #2)
-- Reversal: 20261129083000_ticket_links_venue_withdrawal.down.sql
--
-- With the custody layer off, as launch runs, a customer's withdrawal is one their own wallet signed on their venue
-- account through svc-trade's door, named by its key (`withdraw:<owner>:<draft>`, at most 200 characters, as
-- trade.user_venue_actions keeps it), not a svc-pay uuid. The column becomes text, bounded to that length; every uuid
-- already stored keeps its exact text form. Nothing else changes: the row still holds no amount, and it still refuses
-- update and delete.

ALTER TABLE "support"."ticket_links" ALTER COLUMN "record_id" TYPE text USING "record_id"::text;
ALTER TABLE "support"."ticket_links" DROP CONSTRAINT IF EXISTS "ticket_links_record_id_len";
ALTER TABLE "support"."ticket_links" ADD CONSTRAINT "ticket_links_record_id_len" CHECK (char_length("record_id") BETWEEN 3 AND 200);
