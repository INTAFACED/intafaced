-- Where a group's terms stand among the readings (`look_no`). No order on these terms can be from before them, so a reading that was over by then
-- holds none of their trades, whatever the exchange's clock said. NULL: from before this was written down, and then only the clock counts.
ALTER TABLE partner_desk.desk_splits ADD COLUMN made_no bigint;
