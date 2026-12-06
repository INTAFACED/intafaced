-- Two-sided referral rewards (CM-referral-03, J-campaigns-06 #3). When an invitee qualifies, each side's reward is one
-- reward intent under its business key: the programme, the invitee it is for, the side and the account it is paid to
-- (`referral:<campaign>:<invitee>:<side>:<account>`, period `referral:<invitee>:<side>`). The invitee's own side is paid
-- to the invitee only. Owed once through the reward saga and paid once to that side's connected wallet by the reward
-- payer. Nothing here is a balance. Reversal: the matching .down.sql.

ALTER TABLE campaigns.reward_intents DROP CONSTRAINT IF EXISTS reward_intents_key_ck;
ALTER TABLE campaigns.reward_intents ADD CONSTRAINT reward_intents_key_ck CHECK (
  reward_key = 'task:' || campaign_id || ':' || account_id || ':' || period
  OR (period ~ '^voucher:[^:]+:[1-9][0-9]*$'
    AND reward_key = 'voucher:' || split_part(period, ':', 2) || ':' || account_id || ':' || split_part(period, ':', 3))
  OR (period ~ '^competition:[1-9][0-9]*$'
    AND reward_key = 'competition:' || campaign_id || ':' || split_part(period, ':', 2) || ':' || account_id)
  OR (period ~ '^competition:[1-9][0-9]*:m[1-9][0-9]*$'
    AND reward_key = 'competition:' || campaign_id || ':' || split_part(period, ':', 2) || ':' || account_id || ':'
      || split_part(period, ':', 3))
  OR (period = 'distribution' AND reward_key = 'distribution:' || campaign_id || ':' || account_id)
  OR (period ~ '^pool:[1-9][0-9]*$'
    AND reward_key = 'pool:' || campaign_id || ':' || split_part(period, ':', 2) || ':' || account_id)
  OR (period ~ '^drop:[^:]+$' AND reward_key = 'drop:' || split_part(period, ':', 2) || ':' || account_id)
  OR (period ~ '^referral:[^:]+:(referrer|referee)$'
    AND reward_key = 'referral:' || campaign_id || ':' || split_part(period, ':', 2) || ':' || split_part(period, ':', 3) || ':'
      || account_id
    AND (split_part(period, ':', 3) = 'referrer' OR account_id = split_part(period, ':', 2)))
);
