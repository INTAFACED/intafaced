-- svc-agents · the windows a background run's stop settles (intafaced#10082)
-- Reversal: 20261129190801_background_stop_windows.down.sql
--
-- A stop settles the session's open windows one by one, each in its own commit, and stores its answer only once all are
-- done. When one window failed, the stop's own transaction rolled back, and its retry found the earlier windows already
-- sealed and reported only the ones it settled itself, so the stored `billed` was less than the ledger charged. Each stop
-- now writes here, in its own commit before it settles anything, the windows it will settle; a retry adds the windows
-- open by then and reports every one of them. A row names a window; nothing here is a balance and no value moves here.
-- `run_id` has no foreign key: the rows are written on their own connection while the stop holds its run row FOR UPDATE,
-- which a key check would wait on forever.

CREATE TABLE IF NOT EXISTS "agents"."session_background_run_stop_windows" (
  "run_id"     uuid NOT NULL,
  "window_id"  text NOT NULL,
  "added_at"   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("run_id", "window_id")
);
