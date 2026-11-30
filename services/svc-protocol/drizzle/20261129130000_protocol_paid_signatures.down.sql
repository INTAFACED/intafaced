-- Reverses 20261129130000_protocol_paid_signatures.sql. Dropping it forgets this month's count, so the ceiling starts
-- again from zero; nothing moves and no wallet is touched.
DROP TABLE IF EXISTS "protocol"."paid_signatures";
