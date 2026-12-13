-- Reverses 20261213090000_protocol_test_gifts.sql. Only the box's reports of its TEST sends are forgotten; the box
-- reports them again on its next pass. No wallet or money is touched.
DROP TABLE IF EXISTS "protocol"."test_gifts";
