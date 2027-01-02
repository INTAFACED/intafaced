-- Keys that the person showed they hold, by a signature that names them. Warnings go to those whose key or wallet the account names.
ALTER TABLE "protocol"."followed_accounts" ADD COLUMN "keys" text[] NOT NULL DEFAULT '{}';
