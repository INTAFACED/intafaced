-- svc-identity · the desk's Social feed (intafaced issue 14557). A person who joined Social (`social.settings`) writes
-- plain-text posts, and every joined person reads the newest. `client_request_id` is the post's business key: the same key
-- again answers the post already written. Nothing here moves money.
-- Reversal: 20261208090000_social_posts.down.sql
CREATE TABLE IF NOT EXISTS "identity"."social_posts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "author_id" uuid NOT NULL REFERENCES "identity"."users" ("id") ON DELETE CASCADE,
  "body" text NOT NULL CHECK (char_length("body") BETWEEN 1 AND 500),
  "client_request_id" text NOT NULL CHECK (char_length("client_request_id") BETWEEN 1 AND 200),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "social_posts_author_request_idx" ON "identity"."social_posts" ("author_id", "client_request_id");
CREATE INDEX IF NOT EXISTS "social_posts_created_idx" ON "identity"."social_posts" ("created_at" DESC, "id" DESC);
