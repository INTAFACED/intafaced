-- The login an idea trades with (src/quant/live-run/ideas-login.ts). It may keep orders and signals, and it can read a limit but neither add, change nor remove one, begin a
-- run, or change what its person chose for it. Only svc_trade does that, where the person asks for it.
-- The login itself is made where the database is set up (tooling/infra/postgres-init). Where it is made later, whoever makes it calls this function after it.
CREATE OR REPLACE FUNCTION trade.let_ideas_trade() RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  GRANT USAGE ON SCHEMA trade TO svc_trade_ideas;
  GRANT SELECT ON trade.quant_run_limits, trade.quant_signal_runs, trade.quant_live_runs, trade.quant_live_run_orders, trade.quant_live_halts, trade.quant_run_signals,
    trade.quant_signal_quotes, trade.quant_run_people, trade.quant_run_copied, trade.quant_run_alert_keys, trade.quant_account_holds, trade.user_venue_actions
    TO svc_trade_ideas;
  GRANT INSERT, UPDATE ON trade.quant_live_run_orders, trade.quant_run_signals, trade.quant_signal_quotes, trade.quant_run_people, trade.quant_run_copied
    TO svc_trade_ideas;
  GRANT INSERT, UPDATE, DELETE ON trade.quant_run_alert_keys, trade.quant_account_holds TO svc_trade_ideas;
  GRANT UPDATE (state, end_reason, stopped_at, next_seq, updated_at) ON trade.quant_live_runs TO svc_trade_ideas;
  GRANT UPDATE (holds_trader, follow_told_at, strategy, baseline, wants_flat, end_words, trader_seen_at) ON trade.quant_signal_runs TO svc_trade_ideas;
  -- The person's own limit is read with a lock that makes a change of it wait, and PostgreSQL gives that lock only to whoever may change some column. This one
  -- decides nothing.
  GRANT SELECT, UPDATE (created_at) ON trade.user_venue_daily_loss_limits TO svc_trade_ideas;
END
$$;
REVOKE ALL ON FUNCTION trade.let_ideas_trade() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'svc_trade_ideas') THEN
    PERFORM trade.let_ideas_trade();
  END IF;
END
$$;
