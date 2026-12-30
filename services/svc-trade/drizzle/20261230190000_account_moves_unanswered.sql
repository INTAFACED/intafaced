-- intafaced:destructive the notes of moves in quant_account_holds, which nothing reads any more: the signed moves themselves say the same
-- Whose an account is (src/venue/account-use.ts): a signed move of its money that has no definite answer owns it, and is found here. The note that
-- such a move used to leave in trade.quant_account_holds is no longer written or read, so only starts still leave one there.
CREATE INDEX IF NOT EXISTS user_venue_actions_moves_unanswered_idx
  ON trade.user_venue_actions (venue_id, lower(prepared #>> '{intent,subAccount}'))
  WHERE kind = 'sub_account_transfer' AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true';
DELETE FROM trade.quant_account_holds WHERE moves_money;
