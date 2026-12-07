-- Reverses 20261206120000_protocol_pq_relay_sends.sql. Dropping it forgets today's count, so the cap starts again from
-- zero; nothing moves and no account is touched.
DROP TABLE IF EXISTS "protocol"."pq_relay_sends";
