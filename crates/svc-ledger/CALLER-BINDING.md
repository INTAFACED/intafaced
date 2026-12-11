# Ledger caller binding

svc-ledger decides who is calling from the key that signed the request, not from a name the request claims. Each calling service has its own Ed25519 key pair (S2S v3, `packages/contracts/src/service-keys.ts`); svc-ledger holds only the public keyring, so a service cannot sign as another.

## Modes

`S2S_AUTH_MODE`: unset or `off` accepts the shared `INTERNAL_SERVICE_SECRET` only; `dual` accepts a key or the shared secret; `keypair` accepts a key only. `S2S_SIGNING_KEY` is a secret: deploy environment only, never committed.

## What a door checks

Every door names the services that may call it (`packages/ledger-client/src/gate/door-callers.ts`, recorded into `src/door/callers.rs` by `scripts/record-posting.mjs`). A key-signed service not listed is refused `403 ledger.caller_forbidden`; a door with an empty list refuses every key.

`post` is open to the services that hold a recipe grant (`packages/ledger-client/src/gate/caller-allowlist.ts`, recorded into `src/posting/recorded.rs`). A verified service posting a recipe it has no grant for, or with a body `module` other than the one that recipe uses for it, is refused `403`.

These refusals apply to every key-signed call, in every mode. A key-signed call that fails (wrong key, wrong audience, replay, tampered body) is refused and never retried under the shared secret.

## The shared secret while services move over

A name claimed under the shared secret is not proof; only keys stop a holder of the secret claiming another service's name.

- In production posture (`APP_ENV` other than dev or test) a shared-secret call is still held to the claimed name's door callers and recipe grants (`403 ledger.caller_forbidden`), so no service posts outside its grant and none but svc-ops calls `operatorReverse`.
- On dev and test stacks the claimed name is never refused. In `off` and `dual` such a call is served and every post is counted with reason `unbound` under the claimed service, with a rate-limited warning `ledger caller binding violation`. The warning is rate-limited, the count is not: a quiet log is not a zero count.
- When the count is 0 for every posting service over a full business cycle, switch to `keypair`, which refuses the shared secret at the door.

The token buyback recipes (`buybackOrderHold`, `buybackOrderHoldRelease`, `buybackTakerFill`; `KEY_REQUIRED_RECIPES` in `packages/ledger-client/src/gate/caller-judge.ts`) are refused `ledger.caller_unbound` under the shared secret whenever keys are configured, granted name or not. Rollout order: svc-trade signs with its key before svc-ledger turns keys on while the buyback runs, or its holds, fills and releases are refused (a refused hold leaves no order; a refused fill leaves the buyback's quote in its own hold and the customer maker's base in their order hold until reconcile).

`local-test-fund`, `local-test-seed` (`tooling/scripts`) and both `order-path-smoke.mjs` copies sign with the shared secret and are on no list: they work in `off` or `dual` and stop in `keypair`, by design.
