-- What a run that trades a tested strategy has to know to ask about each closed candle (src/quant/live-run/lab-wants.ts).
-- strategy: the strategy as it was tested, copied when the run was made. Null: nobody can be asked, so the run opens nothing.
-- side_then: which way it really stood when a close was asked about. Null: the signal came from an alert.
ALTER TABLE trade.quant_signal_runs ADD COLUMN strategy jsonb;
ALTER TABLE trade.quant_run_signals ADD COLUMN side_then text CHECK (side_then IN ('long', 'short', 'flat'));
