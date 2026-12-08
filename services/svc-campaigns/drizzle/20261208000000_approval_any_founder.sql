-- Any founder may approve a campaign revision; the approval itself is audited.

ALTER TABLE campaigns.campaigns DROP CONSTRAINT IF EXISTS campaigns_second_person_ck;
ALTER TABLE campaigns.campaign_revisions DROP CONSTRAINT IF EXISTS campaign_revisions_second_person_ck;
