# Ledger caller binding

svc-ledger identifies the caller by the key that signed the request (S2S v3, `packages/contracts/src/service-keys.ts`), not by a claimed name; it holds only the public keyring.

- `S2S_AUTH_MODE`: unset or `off` accepts only the shared `INTERNAL_SERVICE_SECRET`; `dual` a key or the secret; `keypair` a key only. `S2S_SIGNING_KEY` is deploy-environment only, never committed.
- Door callers (`packages/ledger-client/src/gate/door-callers.ts`) and recipe grants (`caller-allowlist.ts`) are recorded into `src/door/callers.rs` and `src/posting/recorded.rs` by `scripts/record-posting.mjs`. A key-signed service outside them, or posting a recipe without a grant or with another `module`, gets `403 ledger.caller_forbidden` in every mode; a failed key-signed call is never retried under the shared secret.
- Shared-secret calls: in production posture they are still held to the claimed name's callers and grants, so only svc-ops calls `operatorReverse`. On dev and test the name is never refused; in `off` and `dual` each post is counted with reason `unbound` (the warning `ledger caller binding violation` is rate-limited, the count is not). Switch to `keypair` once the count is 0 for every posting service over a full business cycle.
- The buyback recipes (`buybackOrderHold`, `buybackOrderHoldRelease`, `buybackTakerFill`; `KEY_REQUIRED_RECIPES`) are refused `ledger.caller_unbound` under the shared secret whenever keys are configured. svc-trade must sign with its key before svc-ledger turns keys on, or holds, fills and releases are refused.
- `local-test-fund`, `local-test-seed` and both `order-path-smoke.mjs` copies sign with the shared secret and stop working in `keypair`, by design.
