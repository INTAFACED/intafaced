# Runbook: owner pre-trade limits (svc-trade)

`TRADE_MAX_ORDER`, `TRADE_MAX_POSITION`, `TRADE_MAX_LOSS` are the owner's decision; this runbook sets none. Do not invent a number to get trading back, and do not raise a limit to unblock one user: it is firm-wide.

- Many users hit `trade.max_*_unset`: one of the three is blank, decimal or mistyped; publish the owner's value and restart svc-trade.
- Units are whole QUOTE-asset integers; check units before suspecting the limit. Retries and recoveries of an already-admitted order, open or bound convert quote are never newly refused, so a lowered limit cannot strand a hold.
- Realised loss is not counted: svc-trade stores no realised PnL, and the owner has named no window for one. `TRADE_MAX_POSITION` covers futures opens only; positions are not netted, so gross exposure can reach about 3x the cap.
- OTC / RFQ is not gated: owner decision, OTC exists for size above the exchange caps. A spot SELL counts against `TRADE_MAX_ORDER` unless flagged reduce-only; a user over the cap exits by splitting the sale. Whether spot sells should be exempt is the owner's call.
