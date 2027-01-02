-- Two alarms end where no machine can see it: the partner has its dollars after all, or the shop gave the rupiah back another way. Somebody here says so.
ALTER TABLE bank.shop_alarms
  ADD COLUMN settled_by text,
  ADD COLUMN settled_why text,
  ADD COLUMN again_by text,
  ADD COLUMN again_why text,
  ADD COLUMN shops_off boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT shop_alarms_settled CHECK ((settled_by IS NULL) = (settled_why IS NULL)
    AND (settled_by IS NULL OR (ended_ms IS NOT NULL AND kind IN ('paid_twice', 'partner_unpaid')))),
  ADD CONSTRAINT shop_alarms_again CHECK ((again_by IS NULL) = (again_why IS NULL));
COMMENT ON COLUMN bank.shop_alarms.settled_by IS 'the person here who said that it is sorted out. The same thing raises no alarm after that, until somebody says that it is not';
COMMENT ON COLUMN bank.shop_alarms.again_by IS 'the person here who said that an earlier one like it was not sorted out after all, which raised this one';
COMMENT ON COLUMN bank.shop_alarms.shops_off IS 'it ended because shops were switched off, and not because it was over';
