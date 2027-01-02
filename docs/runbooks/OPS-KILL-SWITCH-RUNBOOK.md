# Operator kill-switch runbook

The rule: the edge fails closed, and nobody's funds are ever trapped. What to do in a money incident is written down privately (project-state).

## Not live

- Per-flag overrides on the console are browser-session preview until a durable flag store lands; kill state is per edge host; the console has no single sign-on (do not expose `apps/admin` without a network ACL or single sign-on; optional gate `ADMIN_BFF_SHARED_SECRET` with header `x-intafaced-admin-bff`). On `/ledger` the reconciliation controls need `ADMIN_TREASURY_TOKEN`; the freeze doesn't.
- Kill state survives restart only through `EDGE_KILL_STATE_PATH`. A new host or `edgestate` volume has none, so the edge halts every module until an operator records all on: `docker compose -f docker-compose.apps.yml exec -T svc-edge sh -c 'printf %s "{\"killed\":[]}" > "$EDGE_KILL_STATE_PATH"'`, then restart svc-edge.

## Rule of the switch (must hold during an incident)

1. New commitments refuse: 503 `edge.module_killed` (`edge.kill_switch_undecidable` if the check fails).
2. Exits stay open: tRPC `cancel`, `DELETE /api/v1/orders[/:id]`, `POST /api/v1/positions/:id/close`, `POST /api/v1/futures/positions/close-all`. `DELETE /api/v1/positions/:id` does not close or release margin. Under `/api/v1/venue/`, and where a strategy, an order in parts or a regular buy is ended, the edge marks the request and svc-trade refuses whatever opens something in it: a new order, a loan, money into a vault, an entry brought closer.
3. Reads, `/admin/*`, `/health`, `/ready` pass the guard.
4. Only modules in `UPSTREAMS` are enforced; `ws`, `matching`, `ledger`, `edge` are audit-only.
5. `trade` off stops new orders everywhere, also those a strategy, a regular buy or an order in parts sends by itself: the edge tells svc-trade within a second. Closing, reduce-only orders, cancels, spot sells and withdrawals go on.

## New orders stop, in one step, on the host

`node tooling/host/host.mjs stop-orders "<why>"`; `allow-orders` takes it back, `look` says what stands. (Without the host command: `docker compose -f docker-compose.apps.yml exec -T svc-trade node services/svc-trade/dist/new-orders.js stop "<why>"`.) It writes into svc-trade's own table, so it works without the edge, sign-in or the console, and outlives a restart. The next order is refused with `trade.new_orders_stopped`. A stop set here and one set at the edge are two: each is taken back where it was set.

## Use

Kill or enable via `apps/admin` (`EDGE_URL`; the founder's own sign-in with a second factor, `admin:write`; reason of at least 12 characters). `unconfigured`: fix console env, do not trust a local staged flip. `refused` (HTTP 401 or 403): sign in again with the second factor. `unreachable`: the edge timed out or failed; check edge health. Break-glass: `POST $EDGE_URL/admin/kill-switches` with `{"module","disabled","reason"}`.

Ledger freeze, on `/ledger` in the console: a founder's own sign-in with a second factor (`ledger:ops`), and the yes of the other founder each time. svc-ledger also freezes itself when its books don't add up; only two founders start it again. By hand: `POST $EDGE_URL/admin/ledger/freeze` with `{"reason","approvalId","operationId"}`, `/admin/ledger/unfreeze` with the two ids. Without `LEDGER_URL` on svc-edge: 503 `edge.ledger_unreachable`. Freeze after an unverifiable book, not instead of killing one module.

## Not covered

Bank earn / cards / ramps, pay rails, partner and vendor kill paths. Not a launch certificate.
