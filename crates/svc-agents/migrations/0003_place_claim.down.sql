-- intafaced:destructive — guarded reversal of 0003_place_claim.sql: refuses to delete unresolved place claims whose external effect is unknown
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM "agents"."agent_place_intents"
     WHERE "action_id" IS NULL OR "result_json" IS NULL
  ) THEN
    RAISE EXCEPTION 'cannot reverse 0003_place_claim while unresolved place claims exist'
      USING ERRCODE = 'restrict_violation';
  END IF;
END $$;
ALTER TABLE "agents"."agent_place_intents" DROP CONSTRAINT IF EXISTS "agent_place_intents_claim_ck";
ALTER TABLE "agents"."agent_place_intents" ALTER COLUMN "action_id" SET NOT NULL;
ALTER TABLE "agents"."agent_place_intents" ALTER COLUMN "result_json" SET NOT NULL;
