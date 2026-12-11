# ADR: scanner signal inputs (D26-P0-11)

- Owner seal (repo owner, 2026-08-15): the production allow-list of scanner input kinds is empty and there is no ranking recipe. Empty means refuse all ranks. The earlier recipe `abs_change_x_log_volume` was invention and is withdrawn; the service's fixture recipe is test-only.
- Agents must not add kinds (last, volume24h, change24hBps, spread, funding, sentiment, social, ai_score or any other) or a recipe without a later owner ADR that names them.
- Refuse names: `signal_inputs_law_blank`, `inputs_empty`, `ranking_recipe_unknown`, `required_inputs_missing`, `inputs_untrusted` (stale, synthetic, caller-supplied, partner-named, dark plane or unproven feed). A row missing a required field is omitted. Wire key `agents.scanner.signal_inputs_closed`; residual string `D26-P0-11_refuse_closed`.
- No returns-ranked or PnL-ranked board (D-S-18, `2026-08-04-predict-quant-connect-law.md`). No auto-trade from the scanner.
- Tracker `agents.scanner` stays not Done until the owner names kinds and a live data path is honest.
