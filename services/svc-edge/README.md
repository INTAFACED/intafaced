# svc-edge

Turns a bearer token into the signed principal every mounted service requires, and refuses to carry anything else a caller tried to smuggle in. It is the only place that turns proof of identity into authority.

## API

Routes and the upstream table are `src/routes.ts` (`UPSTREAMS`); `/ready` shows what is wired.

- `svc-ledger` and `svc-matching` are deliberately not proxied (shared-secret service-to-service; no user token carries `ledger:write`). A test asserts they never appear. The ledger's operator surface is `/admin/ledger/*`.
- `svc-ws` is not behind the edge (nginx `/ws` goes straight to port 4014), so the edge kill-switch cannot halt market-data sockets (SOCKET §13 `socket.ws-behind-the-edge`).
- An unlisted prefix is 404, never a pass-through. `/internal/*` after a listed prefix is 404 (`edge.s2s_not_proxied`): that traffic is service-to-service.
- In `staging`/`prod` an unset upstream URL refuses 503 `edge.upstream_unwired`; it never falls back to localhost. `EDGE_UPSTREAMS_OFF` (comma list of upstream env vars) does the same in every env; the hosted beta runs only the launch desk's services (#11075).
- `OPTIONS /api/*` is answered at the edge and never forwarded. `/admin/*` is the operator plane (bearer + MFA scopes) and not a CORS surface.
- The proxy buffers with `response.text()`: no websockets or large downloads.

### Security properties

- `x-intafaced-*` and hop-by-hop headers are stripped unconditionally before any decision to set our own, including anonymous and failed-verification paths.
- Region is resolved server-side only. Default `XX` (unresolved) falls through to open defaults; `INTAFACED_REGION_FAIL_CLOSED=true` refuses with `denied.region_unknown` instead.
- The bearer token is never forwarded upstream.
- A bad session token lands as anonymous, not an error, so a caller with an expired token can still reach `auth.refresh`.
- A bad API key is refused at the door (`src/api-key-refusal.ts`) and forwarded nowhere. Only identity's verdict codes count as key refusals; anything else is the edge's own setup failing and is a retryable 503 `edge.authority_unavailable`, never "your key is bad". Restrictions read like a wrong key on purpose, so a caller never learns which half was right. `account_frozen` has no `edge.` prefix because the freeze is svc-identity's state. The scope refusal keeps its published CCXT class (renaming is DV-versioning-02's deprecation process).
- `ifc_` exchange sends the real `Origin` to identity for `domain_whitelist`; client `x-forwarded-origin` is rewritten from `Origin` only. A named `x-product` outside identity's product list cannot open a session; an empty list stays grantor intersection, never an invented default.
- Authenticated forwarding reads current identity authority per request with `IDENTITY_OWNERSHIP_SECRET` (matching identity's `IDENTITY_EDGE_AUTHORITY_SECRET`); it never substitutes the generic service secret. Identity answering "not eligible" means anonymous and the service answers 401; identity not answering is 503 `edge.authority_unavailable` with `Retry-After: 1`, not a sign-out.
- `/ready` must not list `disabledModules`: the halt list is operator-only on `GET /admin/status`.
- The edge holds no database, no bus and no `INTERNAL_SERVICE_SECRET`, so a compromised edge cannot call `ledger.post`.
- The proxy forward to a module carries no service signature in any mode (only the edge-signed principal, or none). `proxyForwardHeaders` takes no signer.
- The edge's own calls to svc-identity and svc-matching are signed with its service key when `S2S_AUTH_MODE` is `dual` or `keypair` (with `S2S_KEYRING`, `S2S_SIGNING_KID`, `S2S_SIGNING_KEY`). The matching operator health read stays unsigned on purpose and needs only `MATCHING_URL`.
- Every reply carries a fresh `x-request-id` (never the caller's), and the same id goes upstream. Edge refusals use `edge.*` codes; a proxied service error gains only `requestId`. Upstream response headers are an allowlist (`reply-envelope.ts`, `idempotency-headers.ts`, `status-badge-proxy.ts`).
- API versions on `/api/v1` (`src/api-version.ts`): a key with no header and no account default is refused 400 `version.unset`, never a silent latest. No `Sunset` header while the owner has set no removal date.

## Operator controls

- `edge.gateway` in `FLAG_REGISTRY` is `NOT_ENFORCED`; flipping it does not take the proxy down. The real kill is `POST /admin/kill-switches` (`admin:write` + MFA + distinct `confirmOperatorId`) and the `onRequest` guard in `control-plane.ts`. Reads and cancels still pass; new commitments get 503 `edge.module_killed`.
- `ws`, `ledger` and `matching` cannot be armed here (400). Use `/admin/ledger/freeze` (durable row on svc-ledger, `admin:treasury`), or halt `trade` for new risk.
- Kill state is process-local; `EDGE_KILL_STATE_PATH` gives single-process restart durability only. No shared multi-replica store: do not invent one without product law.
- Founder `admin:read` with a second factor on a live session may look up ledger transactions and traces (owner decision 2026-10-23); the lookup is forwarded with the operator's own token and recorded by svc-ledger.
- The compliance queue is in-memory and starts empty; cases are opened explicitly, never invented. `partner_cleared` refuses 409 `refuse.partner_absent` while no screening partner exists. Audit attribution is the verified operator token.
- `/health` and `/ready` keep answering under kills.

## CORS

- `EDGE_ALLOWED_ORIGINS`: exact origins, comma-separated. `*` is a boot failure; never echo a wildcard. Credentials only beside an exact allowlisted origin.
- Unset in `staging`/`prod` is a closed door (logged at ERROR, reported on `/ready`), not a boot failure: the edge also serves callers who need no CORS. A malformed list does refuse boot. `dev`/`test` default to `http://localhost:3100` and `http://127.0.0.1:3100`; do not re-add the :3000 pair for convenience.
- Preflight is answered from `Origin` alone, before the route table and before the kill-switch guard, so it reveals neither routes nor halted modules. Refusals carry CORS headers too.
- The exposed response headers are only the request id, the two server times and the five API version headers; none names an account.
- Cookie trap: `svc-ws` `/private/stream` checks no `Origin` and relies on a bearer token. The day an httpOnly session cookie is used there, `svc-ws` needs an origin allowlist on the private upgrade or it is cross-site-hijackable.
- Tests: `src/cors.test.ts`; `src/cors.browser.e2e.test.ts` drives real Chromium (`pnpm exec playwright install chromium`; skips loudly without it).

## Events

None. This service publishes and consumes nothing and owns no data.

## Ledger recipes used

None. No value moves through the edge.

## Configuration

Defaults live in `env.ts`; the traps are:

- `JWT_ACCESS_SECRET` must match svc-identity's, or every login succeeds and every later request is anonymous.
- `EDGE_PRINCIPAL_SECRET` must match every mounted service's.
- `EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS` (1 to 300, no default) and the signing key are set together or boot refuses.
- `EDGE_RATE_LIMIT_MAX` and `_WINDOW_MS` are a required pair (blank refuses boot); owner may set 300 and 60000. `EDGE_BODY_LIMIT_BYTES` is required (blank refuses boot); owner may set 1048576.
- Rate limiting is per replica and keyed on `req.ip`: without `EDGE_TRUST_PROXY` behind a balancer every caller shares one bucket. `EDGE_GEO_COUNTRY_HEADER` requires `EDGE_TRUST_PROXY`.
- `EDGE_SANDBOX_HOSTS` is an owner value with no default; blank refuses every sandbox key (`env.mismatch`, 403).
- `EDGE_AUTHORITY_POSITIVE_CACHE_MS` is at most 1000 ms (identity's revocation lease is 5000 ms); a refusal is never cached.
- `edge.gateway`, geo topology proof, VPN/Tor partner probe, durable compliance case management and the analytics lag probe are not built; do not claim them.
