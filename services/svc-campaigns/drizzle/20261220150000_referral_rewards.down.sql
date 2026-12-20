-- intafaced:destructive reversal of 20261220150000_referral_rewards.sql: drops the referral reward links. Refuses while any
-- referral reward intent exists, since the narrower key rule would not hold for it.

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
);

DROP TABLE IF EXISTS campaigns.referral_rewards;
