# The PayoutQuery model: what it checks and what it covers

`PayoutQuery.tla` is a TLA+ model of one merchant payout on a chain. The payer posts the hold, commits the `dispatched` marker and sends through the chain port (claim the key, sign, journal the signed bytes, broadcast, journal the hash). The transaction waits in the pool, is mined and moves the value or reverts, and a reorg can put it back in the pool until it is at the rail's depth. The payer waits for that depth: moved, it settles; reverted, the hold stays. A reconciler that finds the payout dispatched with no answer asks the chain port about the key: on `not_sent`, or `reverted` at the rail's depth, it gives the held money back and marks the settlement failed; on `sent` it settles; on `unknown` the hold stays and it asks again once something it reads has changed. The chain can go watch-only (no signer) and get its signer back; with no signer a send closes the key and refuses, or throws when signed bytes are already journalled. Both take the payout's session lock. The payer's body runs on the lock's own connection, so a dropped connection frees the lock without the payer noticing while it is inside the rail call. The payer can also die at any step and be retried once; after that, a later retry of the payout resumes journalled signed bytes (`PRetry`). The TLC model checker tries every order of those steps against these rules:

- **NeverPaidTwice** (the promise): a payout's value never both moves on the chain and comes back.
- **ReversedOnce**: the money goes back once.
- **SignedOnce**: one transaction is signed for the key.
- **PaidOutMoved**: a payout settled as paid out moved its value, once its transaction is final. The code breaks it today (#14175, below).
- **No dead end** (TLC's deadlock check, on in every run): the only state with no step out is `Done`, both stopped and the held money answered (settled, given back, or never held). The `before-8828-ends` run keeps the dead end #8828 fixed.

NeverPaidTwice said "never both sent and given back" until #13651. Since #10183 the code gives back the hold of a send that left and reverted at the rail's depth, so "sent" now means the value moved.

## Run it

```
services/svc-pay/model/check.sh
```

It needs Java 11 or later (`java` on the PATH, or `JAVA=/path/to/java`). It downloads the TLA+ tools pinned to v1.7.4 by URL and SHA-256 into `~/.cache/intafaced-tla`. It takes a few seconds. `SHOW_TRACE=1` prints the order of events for each violation.

| Run                              | What                                                                                | Expected                                 |
| -------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- |
| `code-lock-held`                 | the code, the lock never lost, the payer dying and retrying, reorgs, signer switch  | no error (2,218 distinct states)         |
| `code-lock-lost`                 | the code, the lock's connection may drop, every rule                                | no error (5,587 distinct states)         |
| `shallow-settle`                 | the code, PaidOutMoved                                                              | **PaidOutMoved violated**: #14175, open  |
| `shallow-settle-fixed`           | `sent` only at the rail's depth, the lock may drop, every rule                      | no error                                 |
| `before-8828-ends`               | before #8828 (`TakesPending = FALSE`): a claimed key is unknown                     | **deadlock reached**: the #8828 finding  |
| `open-lock-held`                 | before #8604 (`not_sent` left the key open), the lock held                          | no error                                 |
| `open-lock-lost`                 | before #8604, the lock may drop, the promise                                        | **NeverPaidTwice violated**: the finding |
| `open-lock-lost-kept`            | before #8604, the lock may drop, every other rule                                   | no error                                 |
| `broken-no-signed-check`         | `lookupSend` ignores the journalled signed bytes                                    | NeverPaidTwice violated                  |
| `broken-reverse-unkeyed`         | the reverse is not keyed                                                            | ReversedOnce violated                    |
| `broken-resign-on-pending`       | a retry finding a pending claim signs again instead of stalling                     | SignedOnce violated                      |
| `broken-putsigned-ignores-close` | `putSigned` does not need the pending claim, the lock may drop                      | NeverPaidTwice violated                  |
| `broken-reverted-not-final`      | #10183 without its depth check: a reverted receipt gives the hold back before final | NeverPaidTwice violated                  |
| `broken-nosigner-closes-held`    | #12895 closing a key that holds signed bytes                                        | deadlock reached: the hold is stuck      |

The historical runs (`before-8828-ends`, `open-*`, broken 1 to 4) keep the signer on (`CanSwitch = FALSE`), as the code was then.

The `open-*` runs keep the finding: the code before the fix breaks the promise once the lock can drop.

## The finding (fixed, #8604)

Before the fix, `lookupSend` (`services/svc-pay/src/rails/evm-chain.ts`) answered `not_sent` whenever the key has no journalled hash and no journalled signed bytes. That was true before the send claims the key and while it is signing, and in both a send can still leave. With the payout's lock lost, the shortest order of events (`SHOW_TRACE=1`): the payer commits `dispatched` and enters the rail call; its lock's connection drops; the reconciler takes the free lock, hears `not_sent`, posts the reverse and marks the settlement failed; the payer then claims the key, signs and broadcasts. The money leaves on the chain and is also back in the merchant's proceeds.

The fix (`Fixed = TRUE`, now the code): `not_sent` closes the key (`BroadcastStore.close`, `services/svc-pay/src/rails/broadcast-store.ts`). The status query takes the key's claim itself, with the same `INSERT ... ON CONFLICT DO NOTHING` the send uses. If it wins, nothing was or ever will be sent under that key, and the answer is `not_sent`. If it loses, a send holds the key, and the answer is `unknown` until it has a hash. A send that finds the key closed sends nothing (`claim` answers `closed`, `runDurableBroadcast` throws `BroadcastClosedError`). Answering `unknown` for a pending claim alone was tried first and does not hold: the query can come before the send claims the key.

The same on the real chain port: `services/svc-pay/src/rails/evm-chain.send.test.ts`, the two tests under the `PayoutQuery.tla` comment.

## The dead end (fixed, #8828)

Before the fix (`TakesPending = FALSE`, run `before-8828-ends`, `SHOW_TRACE=1`): the payer posts the hold, commits `dispatched` and claims the key; it dies (or its signer throws) before journalling signed bytes; its retry's claim finds the key pending with nothing journalled and stalls; the reconciler hears `unknown`, because a send holds the key, and the hold stays. No step leads out.

The fix (`TakesPending = TRUE`, now the code): `close` also takes a claim that has no signed bytes yet (`UPDATE … SET tx_hash = '__closed__' WHERE tx_hash = '__pending__' AND signed_raw IS NULL`, `services/svc-pay/src/rails/broadcast-store.ts`), and the answer is `not_sent`. That is safe whether the sender is gone or only slow, because `putSigned` needs the pending claim: a send still signing fails there and broadcasts nothing (`broken-putsigned-ignores-close` shows the promise breaks without that). Signed bytes journalled: `held`, `unknown`, as before. The same on the real chain port: `services/svc-pay/src/rails/evm-chain.send.test.ts`, the test of a signer that failed before anything was journalled.

## A reverted send (#10183) and a chain with no signer (#12895)

A journalled hash says only that the send left. `queryPayout` reads its receipt (`sendDepth`): mined and reverted at the rail's depth, the answer is `reverted` and the hold goes back; reverted below the depth, the hold stays, since a reorg can mine the same signed bytes again and move the value (`broken-reverted-not-final` shows the promise breaks without that check). No receipt yet is `unknown`.

With no signer, `send` closes the key before it refuses (`pay.signer_unset`), so a refusal on the payer's own fresh dispatch gives the hold back with nothing sent. Signed bytes or a hash already journalled make `close` answer `held`, and the send throws: the hold waits until a signer is back and a retry resends the same bytes (`PRetry`). Closing such a key would strand the hold for good (`broken-nosigner-closes-held`). After an earlier dispatch a refusal never gives the hold back (`payoutSettlement`'s `priorDispatched`).

## The open finding (#14175)

`queryPayout` answers `sent` for a mined, unreverted send at any depth, and `reconcileDispatchedPayout` settles it; the payer itself waits for the rail's depth. Run `shallow-settle`, `SHOW_TRACE=1`: the payer broadcasts, the transaction is mined, the payer journals the hash and dies; the reconciler hears `sent` at depth 1 and settles; a reorg mines the same bytes again and they revert, now final. The payout reads paid out with nothing moved. Answering `sent` only at the depth keeps every rule (`shallow-settle-fixed`). When #14175 lands, `shallow-settle` changes to expect a pass.

A `not_sent` answer carries `KeyClosed`, a value only `BroadcastStore.close` makes (`ChainSendLookup` in `services/svc-pay/src/rails/chain-port.ts`), so a chain port cannot answer `not_sent` without closing the key: #8604's mistake no longer compiles.

## What it covers

| Model step                      | Code                                                                                                                                                                                                                                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLock`, `PMark`, `PRefused`    | `payoutSettlement`: `withPayoutLock`, the hold, the `dispatched` marker, the reverse on a fresh refusal (`services/svc-pay/src/payment-service/payouts.ts`)                                                                                                                                                                  |
| `PClaim`, `PSign`, `PPutSigned` | `runDurableBroadcast`: `store.claim`, `sign`, `putSigned` (`services/svc-pay/src/rails/durable-broadcast.ts`); with no signer, `send`'s `broadcasts.close` first (`services/svc-pay/src/rails/evm-chain.ts`)                                                                                                                 |
| `PWait`                         | `send`'s `waitForTransactionReceipt` at `minConfirmations`, `EvmSendRevertedError` (`services/svc-pay/src/rails/evm-chain.ts`)                                                                                                                                                                                               |
| `Mine`, `Reorg`, `Deepen`       | the chain: a receipt that moved or reverted, a reorg before the rail's depth, the depth reached                                                                                                                                                                                                                              |
| `SignerOff`, `SignerBack`       | the chain port going watch-only (`signer: null`, custody off) and getting a signer back                                                                                                                                                                                                                                      |
| `PBroadcast`, `PPut`            | `sendRawTransaction` (`services/svc-pay/src/rails/evm-chain.ts`), `store.put` (`services/svc-pay/src/rails/durable-broadcast.ts`)                                                                                                                                                                                            |
| `PCrash`, `PEnd`, `PRetry`      | the payer dying (its lock goes with its connection) and a retry; the call returning; a later retry resuming                                                                                                                                                                                                                  |
| `RLock`, `RQuery`               | `reconcileDispatchedPayout` (`services/svc-pay/src/payment-service/payouts.ts`): `queryPayout` (`services/svc-pay/src/rails/crypto-native.ts`) → `lookupSend` (`broadcasts.close`), `sendDepth` (`services/svc-pay/src/rails/evm-chain.ts`); on `not_sent` or a final `reverted` the reverse, `failed`; on `sent` the settle |
| `LoseLock`                      | the lock's connection dropping while the payer is inside the rail call                                                                                                                                                                                                                                                       |

Not covered: the rail's amount or asset not matching the hold, a transaction dropped from the pool and never mined, a later payout attempt after a failed one, other rails, and the user withdrawal path in `services/svc-pay/src/user-money-service.ts`, which takes the same lock and asks the same port.

## At launch

The merchant payout's hold is on a customer account, so `LEDGER_CUSTODY_LAYER` (off by default) refuses it at launch; the same holds for user withdrawals. The finding matters when the custody layer is switched on.

## Last confirmed

Against `992cefd637` (#13651), 6 Dec 2026 (`check.sh`, TLC 1.7.4, Java 21: every run as expected).

**Out of date since:** nothing.

CI's Model check reruns `check.sh` on every change to svc-pay or a file the table names, and its plan fails when a file or name in the table above is gone (`tooling/ci/model-check.mjs`); whoever changes what a covered step does updates the model and this line.

## Changing it

Run `check.sh` once before you change a covered function or the model, and keep the result: a pass then only says the old description still holds. Update the model from the code, never from what makes it pass; when the code breaks a rule, that is a finding. A rule changes only when the promise changes on purpose: the PR gives the old wording, the new wording and the evidence in the change (a doc comment, a test or the commit message). Keep the bounds unless the change makes them wrong, and name any bound you reduce in the PR. The model's update goes in the same PR as the code change. The method in full: [`create-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/create-formal-verification-skill/SKILL.md) and [`maintain-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/maintain-formal-verification-skill/SKILL.md).
