-- J-campaigns-06 #3 to #8, CM-referral-03 and CM-referral-04: when an invitee qualifies, each side the programme rewards
-- gets one reward intent under its own business key (`referral:<campaign>:<invitee>:<side>`), written in the same
-- transaction that writes qualified, so a crash leaves both or neither. The intent starts held; the reward pass reads the
-- account, releases it, and the reward saga owes it on svc-ledger's rewardOwe recipe; the reward payer pays it to the
-- connected wallet. A side the budget or the per-customer limit can't cover is kept with its refusal and no intent.
-- Nothing here is a balance. Reversal: the .down.sql.

-- One row per invitee and side. `reward_key` names the intent; `skipped` the refusal when no intent was written.
-- `qualified_count`: on the referrer side, how many of the referrer's invitees in this programme had qualified, this one
-- included; `tier`: which of the programme's tiers set the referrer's reward (1 is the first), null for the flat reward.
CREATE TABLE IF NOT EXISTS campaigns.referral_rewards (
  invitee_id text NOT NULL REFERENCES campaigns.referral_invitees (invitee_id),
  side text NOT NULL,
  account_id text NOT NULL,
  campaign_id text NOT NULL REFERENCES campaigns.campaigns (id),
  qualified_count integer,
  tier integer,
  reward_key text UNIQUE REFERENCES campaigns.reward_intents (reward_key),
  skipped text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (invitee_id, side),
  CONSTRAINT referral_rewards_side_ck CHECK (side IN ('referrer', 'referee')),
  CONSTRAINT referral_rewards_outcome_ck CHECK ((reward_key IS NULL) <> (skipped IS NULL)),
  CONSTRAINT referral_rewards_count_ck CHECK ((side = 'referrer' AND qualified_count >= 1)
    OR (side = 'referee' AND qualified_count IS NULL)),
  CONSTRAINT referral_rewards_tier_ck CHECK (tier IS NULL OR (side = 'referrer' AND tier >= 1))
);
CREATE INDEX IF NOT EXISTS referral_rewards_account_idx ON campaigns.referral_rewards (account_id, created_at);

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
    AND reward_key = 'referral:' || campaign_id || ':' || split_part(period, ':', 2) || ':' || split_part(period, ':', 3))
);
