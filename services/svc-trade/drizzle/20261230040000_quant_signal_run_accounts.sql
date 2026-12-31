-- One run at a time on one account: two would each take the other's position for its own. The run that has the account keeps it until nothing of
-- it is open, and the next one can have it then.
ALTER TABLE trade.quant_signal_runs ADD COLUMN holds_account text;
CREATE UNIQUE INDEX quant_signal_runs_account ON trade.quant_signal_runs (holds_account) WHERE holds_account IS NOT NULL;
