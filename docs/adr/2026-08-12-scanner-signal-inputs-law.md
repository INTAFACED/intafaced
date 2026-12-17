# ADR: scanner signal inputs (D26-P0-11)

- Owner seal (repo owner, 2026-08-15): the production input allow-list is empty and there is no ranking recipe; empty refuses all ranks. `abs_change_x_log_volume` was invention and is withdrawn. Agents add no kinds or recipe without a later owner ADR.
- Residual string `D26-P0-11_refuse_closed`, wire key `agents.scanner.signal_inputs_closed`. No returns- or PnL-ranked board (D-S-18); no auto-trade. Stale, synthetic, caller-supplied or unproven inputs are refused by name (`stale`, `missing_fixture`, `incomplete_ticker`, `invalid_decimal`, `no_quotes`); a row missing a required field is omitted, never filled. `agents.scanner` is not Done until the owner names kinds.
