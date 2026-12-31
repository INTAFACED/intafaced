ALTER TABLE identity.assistant_jobs
  ADD COLUMN test_progress text CHECK(test_progress IN ('waiting_for_lab','awaiting_share','needs_owner')),
  ADD COLUMN owner_saw_start boolean NOT NULL DEFAULT false;
