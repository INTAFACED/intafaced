-- When the person was told that their run ended by itself (src/quant/live-run/run-ended-notice.ts). Null on such a run: they still have to be.
ALTER TABLE trade.quant_signal_runs ADD COLUMN end_told_at timestamptz;
