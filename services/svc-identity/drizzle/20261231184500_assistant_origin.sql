-- Keep the invitation reference after acceptance so a decision on another
-- device can tell an accepted invitation from one that was cancelled.
ALTER TABLE identity.assistant_jobs ADD COLUMN invite_id uuid;
