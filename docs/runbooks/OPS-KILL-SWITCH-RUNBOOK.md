# Operator kill-switch runbook

The rule: the edge fails closed, and nobody's funds are ever trapped. What to do in a money incident is written down privately (project-state).

## Not live

- Per-flag overrides on the console are browser-session preview until a durable flag store lands; kill state is per edge host; the console has no single sign-on (do not expose `apps/admin` without a network ACL or single sign-on; optional gate `ADMIN_BFF_SHARED_SECRET` with header `x-intafaced-admin-bff`). Ledger controls on `/ledger` other than the list need `ADMIN_TREASURY_TOKEN`.
- Kill state survives restart only through `EDGE_KILL_STATE_PATH`. A new host or `edgestate` volume has none, so the edge halts every module until an operator records all on: `docker compose -f docker-compose.apps.yml exec -T svc-edge sh -c 'printf %s "{\"killed\":[]}" > "$EDGE_KILL_STATE_PATH"'`, then restart svc-edge.

## Rule of the switch (must hold during an incident)

1. New commitments refuse: 503 `edge.module_killed` (`edge.kill_switch_undecidable` if the check fails).
2. Exits stay open: tRPC `cancel`, `DELETE /api/v1/orders[/:id]`, `POST /api/v1/positions/:id/close`, `POST /api/v1/futures/positions/close-all`. `DELETE /api/v1/positions/:id` does not close or release margin.
3. Reads, `/admin/*`, `/health`, `/ready` pass the guard.
4. Only modules in `UPSTREAMS` are enforced; `ws`, `matching`, `ledger`, `edge` are audit-only.

## Use

Kill or enable via `apps/admin` (`EDGE_URL`, `ADMIN_OPERATOR_TOKEN` with `admin:write` + MFA; reason of at least 12 characters). `unconfigured`: fix console env, do not trust a local staged flip. `refused` (HTTP 401 or 403): check token scopes and MFA. `unreachable`: the edge timed out or failed; check edge health. `EDGE_URL` is the edge's operators' port (4001 in `docker-compose.apps.yml`): the public port has no `/admin`. Break-glass: `POST $EDGE_URL/admin/kill-switches` with `{"module","disabled","reason"}`.

Ledger freeze needs `admin:treasury` (`ADMIN_TREASURY_TOKEN`): `POST $EDGE_URL/admin/ledger/freeze` with `{"reason"}`, `/admin/ledger/unfreeze` with `{}`. Without `LEDGER_URL` on svc-edge: 503 `edge.ledger_unreachable`. Freeze after an unverifiable book, not instead of killing one module.

## Not covered

Bank earn / cards / ramps, pay rails, partner and vendor kill paths. Not a launch certificate.
