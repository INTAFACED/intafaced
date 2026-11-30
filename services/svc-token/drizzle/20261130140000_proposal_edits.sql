-- Each revision of a draft proposal names the caller who wrote it: the author, or an operator editing a member's draft.
-- Revision 1 is the author's create; every later revision has exactly one row here.
CREATE TABLE IF NOT EXISTS "token"."proposal_edits" (
  "proposal_id" text NOT NULL REFERENCES "token"."proposals" ("id"),
  "revision" integer NOT NULL CHECK ("revision" >= 2),
  "editor_id" text NOT NULL,
  "at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("proposal_id", "revision")
);
