-- SHA-256 of a secret that only the owner's downloaded connector carries. An invitation without one can't be taken.
ALTER TABLE identity.assistant_invites ADD COLUMN claim text;
