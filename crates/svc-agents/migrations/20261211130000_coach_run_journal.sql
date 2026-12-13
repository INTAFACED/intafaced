-- svc-agents · a Coach run asked from Journal keeps the journal it answered over (J-portfolio-19 #7)
-- Reversal: 20261211130000_coach_run_journal.down.sql
--
-- The trades of the person's own journal opened after a losing close, as svc-trade read them for this run, so a retry
-- of the same request id shows the very trades the answer was about. It holds no balance.

ALTER TABLE "agents"."coach_runs" ADD COLUMN IF NOT EXISTS "journal" jsonb;
