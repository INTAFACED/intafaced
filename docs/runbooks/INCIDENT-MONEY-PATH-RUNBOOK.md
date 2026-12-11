# Incident runbook: money path (ledger / trade red)

Where this file disagrees with AGENTS.md or the code, they win. Tooling reads this path. Commands to pull a switch: [`OPS-KILL-SWITCH-RUNBOOK.md`](OPS-KILL-SWITCH-RUNBOOK.md). Do not invent a new money control in an incident: if a door is not named here, it is not in this playbook.

## 0. Which door

| What you see                                                    | Contain with                                                                                                                                | Who                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Book unverifiable (recon fail, chain break, freeze already on)  | Ledger posting freeze: `POST /admin/ledger/freeze` on svc-edge (`admin:treasury` + MFA). A module kill is not a substitute.                 | Denon or a treasury-token holder    |
| New trade risk, book still posts                                | Edge module kill `trade`: `POST /admin/kill-switches` (`admin:write` + MFA). Cancels and reads still pass.                                  | Denon / operator with `admin:write` |
| Spot only                                                       | `TRADE_SPOT_ENABLED=false` (svc-trade): `/ready` 503 takes the instance out of the LB. Does not halt futures.                               | Denon                               |
| Futures only                                                    | `TRADE_FUTURES_ENABLED=false`: refuses new futures orders.                                                                                  | Denon                               |
| Engine must stop taking new rest                                | `MATCHING_ENGINE_ENABLED=false`: submissions refuse before journal; cancels and depth still work. An edge kill of `matching` is audit-only. | Denon                               |
| Protocol / INTACHAIN / dex self-custody                         | Stop. Shehzad implements; agents only babysit.                                                                                              | Shehzad                             |
| Host backup, secret rotation, prod RPC, sanctions list, licence | Class X: not authorized here.                                                                                                               | Nitro human (+ counsel)             |
| Restore Postgres / matching journal                             | Not authorized here (section 4). Contain with freeze/kill.                                                                                  |                                     |

Never invent freeze magnitudes, a new kill flag, a second book, or a "halt everything including cancels" switch. A control that traps open risk is not a safety control.

## 1. Detect: traps the code does not state

- Unauthenticated `/ready` is for load balancers, not the operator halt oracle: svc-edge `/ready` omits `disabledModules`. The operator halt list is `GET /admin/status` and `GET /admin/kill-switches` (`admin:write` + MFA).
- A frozen ledger leaves LB rotation (`/ready` 503); `/health` still answers 200 with freeze fields. Liveness is not posting.
- svc-trade `/ready` is 503 on engine sequence regressions against `trade.fills`, or when a traded market's engine counter cannot be read.
- Matching journal against the book: resting orders replay with no local proof of ledger holds. Compare with `POST /reconcile` (service credentials). The caller job `TRADE_RECONCILE_JOBS_ENABLED` defaults off ([`../ENGINE-LEDGER-RECONCILE-HANDOFF.md`](../ENGINE-LEDGER-RECONCILE-HANDOFF.md)). Alarm only: do not auto-delete funded orders.
- svc-trade exposes no `/metrics`; svc-edge does (`tooling/infra/prometheus.yaml`, `tooling/infra/grafana/dashboards/edge-slo.json`). Do not invent a per-service scrape.
- An edge kill cannot halt `svc-ws` (outside the door). A green halt on `/admin/status` does not mean the tape is dead.

## 2. Contain

- Freeze: `GET/POST /admin/ledger/freeze`, `POST /admin/ledger/unfreeze` on the edge (`admin:treasury` + MFA). Without `LEDGER_URL` on the edge they return 503 `edge.ledger_unreachable`, never a fake success. Use it after an unverifiable book, not instead of killing one module.
- Ledger operator HTTP: `GET/POST /operator/freeze`, `POST /operator/unfreeze`, `POST /operator/reconcile`.
- `LEDGER_POSTING_ENABLED=false` freezes at boot and can never thaw via that flag. It is not the interactive lever.
- Edge kill: enforced only for modules in `UPSTREAMS` (`services/svc-edge/src/routes.ts`). Killing `ws`, `matching`, `ledger`, `edge` is audit-only. Under a `trade` kill, cancels and position close paths still pass (`ALWAYS_ALLOWED_REST` in `kill-switch.ts`); `DELETE /api/v1/positions/:id` does not close. Kill state is per host (`EDGE_KILL_STATE_PATH`).
- Other flags: `TRADE_CONVERT`, `TRADE_ALGO`, `TRADE_MM_SEED_ENABLED` (default off), per-market `setMarketStatus`.
- Rolling back a deploy is not a kill switch. Pay rails, bank earn and partner vendor kills are not covered here; a vendored Java dual-book needs its own halt.
- Reasons for unfreeze and un-kill: at least 12 characters.
- Do not share `admin:treasury` or `admin:write` tokens in chat or commits.

## 3. Roles

- **Denon:** incident technical lead. Chooses freeze, module kill or plane flag; runs `/operator/reconcile`; authorizes unfreeze only after the book verifies. Does not invent freeze magnitudes or close Class X.
- **Nitro human (Class X):** secrets, prod/staging host acts, licence, sanctions content, wallet_rpc go-live, taking or restoring a database backup (threat-model row 15, owner), rotating leaked credentials.
- **Shehzad:** the red is Protocol Plane / INTACHAIN / bridge / dex self-custody / venue contracts.
- **Agents:** detect, page the right human, operate existing doors if credentials are already in the environment, keep cancels working, write an honest incident note. They do not invent kill/freeze policy, restore data, or expose `apps/admin` without ACL/SSO.

## 4. Restore is not authorized by this runbook

A bounded local `ledger`-schema drill ran ([`../MONEY-BACKUP-RESTORE-DRILL.md`](../archive/MONEY-BACKUP-RESTORE-DRILL.md)). It does not authorize `pg_restore`, journal replay, volume copying or production cutover. Production/PITR/off-host retention and coordinated matching/trade/domain restore are unproven. Restoring only one of matching journal and Postgres fills is how the sequence-regression `/ready` 503 arises ([`../adr/2026-08-07-fill-sequence-key-stays.md`](../adr/2026-08-07-fill-sequence-key-stays.md)). Contain with section 2; unfreeze only when posting is legal on the proved book, Denon's call.

## 5. After contain

1. Keep cancels working; confirm with a cancel, not a new place.
2. Reconcile with `POST /operator/reconcile`; freeze-on-mismatch is coded, do not skip it to look green. `503 ledger.reconcile_incomplete` is neither green nor red: the check did not finish (5a). `409 ledger.reconcile_in_progress`: another run is going; wait and ask again.
3. If `TRADE_RECONCILE_JOBS_ENABLED` logs `REFUSE`, an operator resolves it; auto-delete covers unfunded pending only.
4. A hole in procedure is patched here or in the kill runbook; a hole in code is a different tracker id.

## 5a. Reconcile incomplete or stale

- `mismatch` (a finished proof found drift, a broken chain, an unbalanced asset, a corrupt stored amount or a non-text `chain_tip`) freezes at once, reason `reconciliation mismatch`. Treat as a real incident (section 2).
- `incomplete` is any error that did not prove the book wrong (Postgres, TLS such as `CERT_HAS_EXPIRED`, no error code, a snapshot write after a green proof). It does not freeze until `RECONCILE_MAX_CONSECUTIVE_INCOMPLETE` (default 3) in a row, then the tick freezes as `reconcile_unproven`. Log: FATAL `LEDGER RECONCILIATION INCOMPLETE` (`phase`, `errorCode`, `consecutiveIncomplete`); the same facts are in `ledger.reconcile_runs` and `intafaced.ledger.reconciliation_run.failed`.
- `57014` is a statement timeout (`LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS`, default 10 minutes, max 1 hour). Inspect lock waits and query duration first (a blocked foreign-key check can time out too); raise the bound only on that evidence. Other codes: check Postgres first.
- Run `POST /operator/reconcile`: `ok: true` writes an `ok` run and resets the stale clock. The job retries by itself with backoff (next tick, then after 2, 4, 8 ticks, then every 9th); no restart needed.
- The streak clears when an `ok` or `mismatch` run is recorded. An operator thaw does not reset it: while the larger of the process count and the `reconcile_runs` rows is at the limit, the next incomplete run freezes again as `reconcile_unproven`.
- Stale means no `ok` run within `LEDGER_RECONCILE_MAX_STALE_HOURS` (default 24): FATAL `LEDGER RECONCILIATION STALE` every tick, posting unchanged. No pager is wired; operators watch logs and `ledger_reconcile_last_verified_timestamp_seconds`. Diagnose as for incomplete and check `lastVerifiedAt` / `lastVerifiedSeq` advance.
- Posts continue during a proof; a break from a moment ago is frozen when the proof finishes (accepted: `../adr/2026-10-14-ledger-reconcile-snapshot-no-freeze-on-incomplete.md`).

## 6. Known residuals

- Production/PITR/off-host/cross-store recovery unproven.
- Multi-replica kill-switch store, operator SSO, flag store, console reconcile stub: [`OPS-KILL-SWITCH-RUNBOOK.md`](OPS-KILL-SWITCH-RUNBOOK.md) section 13.
- The edge cannot halt `svc-ws`; the `edge.gateway` flag is `NOT_ENFORCED` (live kill is `/admin/kill-switches`).
- Admin BFF shared token without network ACL is a P0 residual and a ship gate for real money.
