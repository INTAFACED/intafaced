# svc-edge

Turns a bearer token into the signed principal every mounted service requires, and refuses to carry anything else a caller tried to smuggle in.

## API

Routes are `src/routes.ts` (`UPSTREAMS`). An unlisted prefix is 404, never a pass-through, and `/internal/*` after a listed prefix is 404 `edge.s2s_not_proxied`: the edge holds no service secret to forward.

- `svc-ledger` is deliberately not proxied. `svc-ws` is behind nginx `/ws`, so the edge kill-switch cannot halt market-data sockets.
- In `staging`/`prod` an unset upstream URL refuses 503 `edge.upstream_unwired`, never localhost (hosted beta runs only the launch desk's services, #11075). The proxy buffers with `response.text()`: no websockets or large downloads.
- A sign-in check that did not arrive in time, whose lease ran out on the way, or that identity could not make is a 503 `edge.authority_unavailable` with `retry-after` at every door, never a 401: the app signs a tab out on a second 401 (`src/session-live.ts`).
- A bad session token lands as anonymous so `auth.refresh` stays reachable. A bad API key is refused at the door (`src/api-key-refusal.ts`); only identity's verdict codes count, anything else is a retryable 503 `edge.authority_unavailable`. The scope refusal keeps its published CCXT class (DV-versioning-02).
- Authenticated forwarding uses `IDENTITY_OWNERSHIP_SECRET` (matching identity's `IDENTITY_EDGE_AUTHORITY_SECRET`), never the generic service secret. `/ready` must not list `disabledModules`.
- No database, bus or `INTERNAL_SERVICE_SECRET`. `/api/v1` with no version header and no account default is refused 400 `version.unset`; no `Sunset` header while the owner has set no removal date.
- Upstream response headers are an allowlist (`reply-envelope.ts`, `idempotency-headers.ts`, `status-badge-proxy.ts`).
- No other website may frame a ramp, checkout or bank page: passkeys and money-out step-up fail in cross-origin frames.

## Operator controls

- `edge.gateway` in `FLAG_REGISTRY` is `NOT_ENFORCED`; the real kill is `POST /admin/kill-switches` and the `onRequest` guard in `control-plane.ts`. `ws` and `ledger` cannot be armed there; use `/admin/ledger/freeze`. With several doors on one host (`src/doors.ts`) the operators' process writes `EDGE_KILL_STATE_PATH` and every other reads it again before its next decision. Another host doesn't share it.
- Founder `admin:read` with a second factor may look up ledger transactions and traces (owner decision 2026-10-23).
- `partner_cleared` refuses 409 `refuse.partner_absent` while no screening partner exists.

## CORS

- `EDGE_ALLOWED_ORIGINS`: `*` is a boot failure. Unset in `staging`/`prod` is a closed door. Do not re-add the :3000 dev pair.
- `svc-ws` `/private/stream` checks no `Origin`; an httpOnly session cookie there needs an origin allowlist.
- `OPTIONS` is answered at the edge from `Origin` alone, never proxied, and runs before the kill-switch guard so an unauthenticated caller cannot learn which modules are halted.
- Region is resolved server-side only (a client would pick its own regulator); default `XX` means unresolved with open defaults, not a lock-down, and `INTAFACED_REGION_FAIL_CLOSED` refuses it `edge.geo_region_unknown`.

## Events

None.

## Ledger

None.

## Configuration

- `JWT_ACCESS_SECRET` must match svc-identity's, or every later request is anonymous. `EDGE_PRINCIPAL_SECRET` must match every mounted service's.
- `EDGE_RATE_LIMIT_MAX`/`_WINDOW_MS` and `EDGE_BODY_LIMIT_BYTES` are required (owner may set 300, 60000, 1048576); `EDGE_SANDBOX_HOSTS` is an owner value, blank refuses sandbox keys. `EDGE_DOORS` processes answer the public port, and `/admin/*` is on the next port alone. They count one limit together (`src/shared-counts.ts`), so rate limiting is per host on `req.ip`: set `EDGE_TRUST_PROXY` behind a balancer.
- `EDGE_AUTHORITY_POSITIVE_CACHE_MS` is at most 1000 ms. Not built, do not claim: geo topology proof, VPN/Tor partner probe, durable compliance case management.
