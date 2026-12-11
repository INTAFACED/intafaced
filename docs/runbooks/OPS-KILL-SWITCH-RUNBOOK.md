# Operator kill-switch runbook

Halts a module without a deploy, and freezes the ledger to halt all value movement. Law: `INTAFACED_DEFINITIVE_BUILD.md` section 14.6 (private: INTAFACED/project-state `product/`): edge fail-closed, never trap funds. Who does what when ledger/trade is red: [`INCIDENT-MONEY-PATH-RUNBOOK.md`](INCIDENT-MONEY-PATH-RUNBOOK.md).

## Not live

- Per-flag env / flag-store overrides staged on the console are browser-session preview until a durable flag store lands (section 13).
- Ledger reconciliation controls on `/ledger`: everything but the list needs `ADMIN_TREASURY_TOKEN`; without it they show as parked with that setting named.
- The console has no operator SSO: tokens are deployment credentials. P0 residual: anyone who can reach the `apps/admin` BFF routes can use the shared operator token. Do not expose admin without network ACL / SSO (ship gate for real money). Optional BFF gate: set `ADMIN_BFF_SHARED_SECRET` and inject header `x-intafaced-admin-bff` from the reverse proxy after SSO.
- Kill state survives a restart only through `EDGE_KILL_STATE_PATH` (default `.data/edge-kill-state.json`), per host. A new host or a new `edgestate` volume has no state file, so the edge halts every module until an operator records all modules on: `docker compose -f docker-compose.apps.yml exec -T svc-edge sh -c 'printf %s "{\"killed\":[]}" > "$EDGE_KILL_STATE_PATH"'`, then `docker compose -f docker-compose.apps.yml restart svc-edge`. `.github/workflows/stack-rehearsal.yml` does exactly this.

## Rule of the switch (must hold during an incident)

1. New commitments refuse: 503 `edge.module_killed` (or `edge.kill_switch_undecidable` if the check fails: fail closed).
2. Users can still get out: tRPC `cancel`, `DELETE /api/v1/orders[/:id]`, `POST /api/v1/positions/:id/close`, `POST /api/v1/futures/positions/close-all`. `DELETE /api/v1/positions/:id` does not close or release margin.
3. Reads still pass.
4. `/admin/*`, `/health`, `/ready` are outside the kill guard, so the operator can un-kill and the LB can probe.
5. Only modules mapped in `UPSTREAMS` are enforced. Killing `ws`, `matching`, `ledger`, `edge` is audit-only; the board labels these "Not edge-enforced."

A control that traps open risk is not a safety control.

## Pull a module switch

Via `apps/admin` (preferred): set `EDGE_URL` and `ADMIN_OPERATOR_TOKEN` (`admin:write` + MFA) on the console; open `/`; the control-plane panel must show reachable; kill or enable the module with a reason of at least 12 characters (server-enforced); confirm the audit line. Status `unconfigured` means the console cannot reach the edge: fix env, do not trust a local staged flip. Status `unreachable`: check token scopes, MFA and edge health.

Break-glass:

```bash
curl -sS -H "Authorization: Bearer $ADMIN_OPERATOR_TOKEN" "$EDGE_URL/admin/kill-switches" | jq .
curl -sS -H "Authorization: Bearer $ADMIN_OPERATOR_TOKEN" "$EDGE_URL/admin/status" | jq .
curl -sS -X POST -H "Authorization: Bearer $ADMIN_OPERATOR_TOKEN" -H "content-type: application/json" \
  -d '{"module":"trade","disabled":true,"reason":"incident: halt new risk while investigating fill anomaly"}' \
  "$EDGE_URL/admin/kill-switches" | jq .
```

Re-enable with `"disabled":false`. `module` must be a known `ModuleId` from `@intafaced/config`.

## Ledger freeze (separate authority: `admin:treasury`)

```bash
curl -sS -H "Authorization: Bearer $ADMIN_TREASURY_TOKEN" "$EDGE_URL/admin/ledger/freeze" | jq .
curl -sS -X POST -H "Authorization: Bearer $ADMIN_TREASURY_TOKEN" -H "content-type: application/json" \
  -d '{"reason":"reconciliation mismatch — freeze until book verifies"}' "$EDGE_URL/admin/ledger/freeze" | jq .
curl -sS -X POST -H "Authorization: Bearer $ADMIN_TREASURY_TOKEN" -H "content-type: application/json" \
  -d '{}' "$EDGE_URL/admin/ledger/unfreeze" | jq .
```

The console hop is `/api/ledger-freeze` with `ADMIN_TREASURY_TOKEN`. Without `LEDGER_URL` on svc-edge the endpoints return 503 `edge.ledger_unreachable`, never a fake success. Freeze after an unverifiable book, not instead of killing one module.

## 13. Sockets (named residuals)

1. Durable multi-replica kill-switch store: state is per edge host.
2. Operator SSO: audit names the console principal.
3. Flag store: per-flag overrides on the board are session staging.
4. In-service `set...Enabled` hooks are boot-env only for some services; the edge perimeter is the reachable switch.

## Not covered

Bank earn / cards / ramps money paths, pay rails, partner and vendor kill paths, and a vendored Java dual-book (needs its own halt). This is operator tooling, not a launch certificate.
