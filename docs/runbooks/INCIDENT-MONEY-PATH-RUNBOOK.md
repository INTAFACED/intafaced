# Incident runbook: money path (ledger / trade red)

Where this file disagrees with AGENTS.md or the code, they win. Tooling reads this path. Kill-switch commands: [`OPS-KILL-SWITCH-RUNBOOK.md`](OPS-KILL-SWITCH-RUNBOOK.md). Do not invent a new money control, freeze magnitude, second book or "halt everything including cancels" switch (it traps open risk); a door not named here is not in this playbook.

## 0. Which door

- Book unverifiable: ledger freeze `POST /admin/ledger/freeze` on svc-edge (`admin:treasury` + MFA; Denon or treasury-token holder); a module kill is no substitute. New trade risk with the book posting: edge kill `trade` via `POST /admin/kill-switches` (`admin:write` + MFA). Spot only: `TRADE_SPOT_ENABLED=false`; futures only: `TRADE_FUTURES_ENABLED=false`; stop new rest: `MATCHING_ENGINE_ENABLED=false` (an edge kill of `matching` is audit-only).
- Protocol / INTACHAIN / dex self-custody: stop; Shehzad implements, agents only babysit. Host backup, secret rotation, prod RPC, sanctions list, licence: Class X, Nitro human (+ counsel). Restoring Postgres or the matching journal is not authorized here (section 4).

## 1. Detect: traps the code does not state

- Unauthenticated `/ready` is for load balancers; svc-edge `/ready` omits `disabledModules`. The halt list is `GET /admin/status` and `GET /admin/kill-switches`. A frozen ledger leaves LB rotation but `/health` stays 200: liveness is not posting. An edge kill cannot halt `svc-ws`.
- svc-trade `/ready` 503 means engine sequence regression against `trade.fills` or an unreadable engine counter. svc-trade has no `/metrics`; do not invent a per-service scrape.
- Resting orders replay with no local proof of ledger holds; compare with `POST /reconcile`. `TRADE_RECONCILE_JOBS_ENABLED` defaults off ([`../ENGINE-LEDGER-RECONCILE-HANDOFF.md`](../ENGINE-LEDGER-RECONCILE-HANDOFF.md)); alarm only, never auto-delete funded orders.

## 2. Contain

- Freeze/unfreeze on the edge need `admin:treasury` + MFA; without `LEDGER_URL` they return 503 `edge.ledger_unreachable`. Ledger operator HTTP: `/operator/freeze`, `/operator/unfreeze`, `/operator/reconcile`. `LEDGER_POSTING_ENABLED=false` freezes at boot and never thaws via that flag. Unfreeze and un-kill reasons: at least 12 characters. Never share tokens in chat or commits.
- Edge kill is enforced only for modules in `UPSTREAMS` (`services/svc-edge/src/routes.ts`); under a `trade` kill cancels and position close paths still pass, and `DELETE /api/v1/positions/:id` does not close. Kill state is per host. Rolling back a deploy is not a kill switch; pay rails, bank earn, partner vendor kills and a vendored Java dual-book are not covered.

## 3. Roles

- **Denon:** technical lead; chooses freeze, kill or flag; runs `/operator/reconcile`; authorizes unfreeze only after the book verifies. **Nitro human (Class X):** secrets, prod/staging host acts, licence, sanctions content, wallet_rpc go-live, database backup/restore (threat-model row 15, owner), rotating leaked credentials. **Shehzad:** Protocol Plane / INTACHAIN / bridge / dex / venue contracts.
- **Agents:** detect, page the right human, use existing doors if credentials are in the environment, keep cancels working, write an honest note. They do not invent policy, restore data, or expose `apps/admin` without ACL/SSO.

## 4. Restore is not authorized by this runbook

A local `ledger`-schema drill ran ([`../MONEY-BACKUP-RESTORE-DRILL.md`](../archive/MONEY-BACKUP-RESTORE-DRILL.md)); it does not authorize `pg_restore`, journal replay, volume copying or cutover. Production/PITR/off-host and coordinated restore are unproven; restoring only one of journal and Postgres fills causes the sequence-regression 503 ([`../adr/2026-08-07-fill-sequence-key-stays.md`](../adr/2026-08-07-fill-sequence-key-stays.md)). Contain with section 2; unfreeze only when posting is legal on the proved book (Denon).

## 5. After contain

Keep cancels working and confirm with a cancel. Reconcile with `POST /operator/reconcile`; freeze-on-mismatch is coded, do not skip it. `503 ledger.reconcile_incomplete` is neither green nor red (5a); `409 ledger.reconcile_in_progress`: wait. If `TRADE_RECONCILE_JOBS_ENABLED` logs `REFUSE`, an operator resolves it (auto-delete covers unfunded pending only).

## 5a. Reconcile incomplete or stale

- `mismatch` (finished proof found drift, broken chain, unbalanced asset, corrupt amount or non-text `chain_tip`) freezes at once, reason `reconciliation mismatch`: a real incident. `incomplete` is any error that did not prove the book wrong (Postgres, TLS, snapshot write after a green proof); it freezes as `reconcile_unproven` only after `RECONCILE_MAX_CONSECUTIVE_INCOMPLETE` (default 3) in a row. Log FATAL `LEDGER RECONCILIATION INCOMPLETE`; facts also in `ledger.reconcile_runs`.
- `57014` is a statement timeout (`LEDGER_RECONCILE_STATEMENT_TIMEOUT_MS`, default 10 min, max 1 h): inspect lock waits first, raise the bound only on that evidence. `POST /operator/reconcile` with `ok: true` resets the stale clock; the job retries itself with backoff.
- The streak clears when an `ok` or `mismatch` run is recorded. An operator thaw does not reset it: while the larger of the process count and the `reconcile_runs` rows is at the limit, the next incomplete run freezes again.
- Stale means no `ok` run within `LEDGER_RECONCILE_MAX_STALE_HOURS` (default 24): FATAL `LEDGER RECONCILIATION STALE` every tick, posting unchanged, no pager wired; watch logs and `ledger_reconcile_last_verified_timestamp_seconds`. Posts continue during a proof (accepted: `../adr/2026-10-14-ledger-reconcile-snapshot-no-freeze-on-incomplete.md`).

## 6. Known residuals

Production/PITR/off-host recovery unproven; multi-replica kill store, operator SSO, flag store, console reconcile stub: [`OPS-KILL-SWITCH-RUNBOOK.md`](OPS-KILL-SWITCH-RUNBOOK.md) section 13; `edge.gateway` is `NOT_ENFORCED`; admin BFF shared token without network ACL is a P0 residual and a ship gate for real money.
