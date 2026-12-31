-- How often an account stopped being somebody's own, because another key owned it or they took it off their list. The word that it is theirs again carries
-- this number, so it is a new one each time and none is lost for looking like the one from before.
ALTER TABLE "protocol"."followed_accounts" ADD COLUMN "own_ended" integer DEFAULT 0 NOT NULL;
