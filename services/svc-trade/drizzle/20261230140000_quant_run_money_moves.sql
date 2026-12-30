-- Since when money of a run that is over is on its way home from its account (src/quant/live-run/strategy-door.ts, bringBack). Null: it isn't. Until the
-- exchange has answered, no other run gets that account.
ALTER TABLE trade.quant_signal_runs ADD COLUMN moves_money_since timestamptz;
