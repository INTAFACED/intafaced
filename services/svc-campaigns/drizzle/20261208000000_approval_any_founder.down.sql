-- Reverses 20261208000000_approval_any_founder.sql.

ALTER TABLE campaigns.campaigns ADD CONSTRAINT campaigns_second_person_ck CHECK (
  approved_by IS NULL OR (submitted_by IS NOT NULL AND approved_by <> submitted_by AND approved_by <> created_by)
);
ALTER TABLE campaigns.campaign_revisions ADD CONSTRAINT campaign_revisions_second_person_ck CHECK (approved_by <> submitted_by);
