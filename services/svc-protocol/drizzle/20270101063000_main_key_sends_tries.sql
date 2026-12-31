-- How often the same transaction was handed in. One that came more than once isn't forgotten when one of the tries is turned away.
ALTER TABLE "protocol"."main_key_sends" ADD COLUMN "tries" integer NOT NULL DEFAULT 1;
