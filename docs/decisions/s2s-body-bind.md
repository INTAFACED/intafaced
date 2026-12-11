# Decision: S2S body binding (L2-6)

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

The service-to-service v1 HMAC signed `service\ntimestamp` and not the body, so a captured signature was replayable against any body on any procedure of that service for 300 seconds. v2 signs a digest of the body (`serviceAuthHeadersForBody` in `packages/contracts/src/service-auth.ts`).

## Flip procedure (`INTERNAL_SERVICE_BODY_BIND`)

- Only `require` gives body integrity. `accept-both` still accepts a captured v1 call.
- Production posture is `APP_ENV` anything other than exactly `dev` or `test`, staging included. There, a service holding `INTERNAL_SERVICE_SECRET` refuses to boot (`config.s2s_body_bind_not_required`) unless the value is exactly `require`. Unset, `accept-both`, a typo and a different case all refuse.
- The host `.env` must say `INTERNAL_SERVICE_BODY_BIND=require` before deploying. Compose still defaults it to `accept-both`.
- A process holding no `INTERNAL_SERVICE_SECRET` (svc-edge, svc-notify, apps/admin) is not affected.
- No flag turns the refusal off. Rollback of a bad flip is a redeploy of the previous build. There is deliberately no `off` mode: once callers sign v2, a verifier that ignores the digest rejects every call.
- The tRPC door is `require` in code and ignores the variable; svc-identity pins `require` so the knob cannot downgrade `rank.awardXp`. The variable decides only the raw `/internal` routes.
- Rollout order if a verifier ever runs old code: roll verifiers (svc-ledger, svc-matching) before callers; a v2 caller against an old verifier gets immediate 401s.
- Each verifier logs a warning on every accepted v1 call naming the calling service. Silence for a full 300 s window, across every caller's duty cycle, means `require` is safe.
- Every verifier on a raw route must install `retainRawBody` on the instance serving it, and tRPC services must pass the whole request to `edgeContext(req)`, not `{ headers, id }`; otherwise `require` has no bytes to check (`body-unavailable`).

## Traps

- The digest is sha256 of the raw wire bytes, never of a re-serialised object. A caller with no body signs the empty digest.
- A bodyless signature does not bind method or path: for 300 s it is valid against every bodyless S2S route and tRPC GET. Treat an empty-body GET signature as a short-lived bearer for any read-only S2S route. Binding the target is the deferred v3 and needs a survey of proxy and mount topology first.
- Every service shares one secret, so any service can mint any other's signature. Per-service keypairs are a separate design.
