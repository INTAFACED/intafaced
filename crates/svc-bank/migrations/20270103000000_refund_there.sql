-- When whoever paid had their dollars again. In dollars the network's word is that moment; in rupiah the partner has its rupiah (`gave_ms`) a little earlier.
CREATE OR REPLACE VIEW bank.till_refunds AS
  SELECT user_id, id, sale, ref, minor, made_ms, refused_ms, gave_ms, new_guest, day, back_ms FROM bank.shop_refunds
  UNION ALL
  SELECT user_id, id, sale, id, minor, made_ms, NULL, gave_ms, false, day, gave_ms FROM bank.till_backs;
