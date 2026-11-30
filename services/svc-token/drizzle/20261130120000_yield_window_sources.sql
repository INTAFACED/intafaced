-- #10401: a yield window records which module fee pots it swept, and how much
-- from each.
--
-- The sweep is keyed per (window, module). The header kept only the total, so
-- a re-run of a claimed window with the same total from a different module
-- passed the total check and swept that other module's pot as well.
--
-- `sources` holds the sorted [module, amount] split as written at first claim.
-- A re-run must name the same split. A header claimed before this column
-- existed stays NULL: nothing can say which pots it swept, so the service
-- refuses to resume it rather than guess.

ALTER TABLE "token"."yield_windows" ADD COLUMN IF NOT EXISTS "sources" text;
