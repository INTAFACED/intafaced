# Decision: S2S body binding (L2-6)

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

v1 HMAC signed `service\ntimestamp`, not the body, so a captured signature replayed against any body for 300 s. v2 signs a body digest (`serviceAuthHeadersForBody`, `packages/contracts/src/service-auth.ts`).

## Flip procedure (`INTERNAL_SERVICE_BODY_BIND`)

- Only `require` gives body integrity; `accept-both` still accepts a captured v1 call. Outside exact `dev`/`test` (staging included) a service holding `INTERNAL_SERVICE_SECRET` refuses to boot (`config.s2s_body_bind_not_required`) unless the value is exactly `require`. Compose still defaults to `accept-both`, so the host `.env` must say `require` before deploying.
- There is no `off` mode (once callers sign v2, a verifier ignoring the digest rejects every call); rollback is a redeploy of the previous build. The tRPC door is `require` in code; the variable decides only raw `/internal` routes.
- If a verifier runs old code, roll verifiers (svc-ledger, svc-matching) before callers, or v2 callers get 401s. Each verifier warns on every accepted v1 call naming the caller; silence for a full 300 s window across every caller's duty cycle means `require` is safe.
- Raw-route verifiers must install `retainRawBody`, and tRPC services must pass the whole request to `edgeContext(req)`, or `require` has no bytes (`body-unavailable`).

## Traps

- The digest is sha256 of the raw wire bytes, never a re-serialised object; no body signs the empty digest rather than omitting the header, so a body cannot be bolted onto a bodyless call (matching's cancel is a DELETE). The digest header's presence is the v1/v2 marker; there is no version header.
- A bodyless signature binds no method or path: for 300 s it is valid against every bodyless S2S route and tRPC GET. Binding the target is the deferred v3, needing a proxy and mount topology survey.
- All services share one secret, so any can mint another's signature; per-service keypairs are a separate design.
