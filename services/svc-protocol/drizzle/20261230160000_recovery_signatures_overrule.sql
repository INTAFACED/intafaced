-- intafaced:destructive the primary key gets one column more, so it is taken away and made again; no row and no column goes
-- A guardian signs for a claim that the main key can stop, or for one that it can't. Whoever signs both has two rows.
ALTER TABLE "protocol"."recovery_signatures" ADD COLUMN "overrules" boolean NOT NULL DEFAULT false;
ALTER TABLE "protocol"."recovery_signatures" DROP CONSTRAINT "recovery_signatures_pkey";
ALTER TABLE "protocol"."recovery_signatures" ADD PRIMARY KEY ("chain_id", "account", "new_owner", "overrules", "round", "deadline", "signer");
