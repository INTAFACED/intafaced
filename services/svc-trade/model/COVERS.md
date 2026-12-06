# The OneHold model: what it checks and what it covers

`OneHold.tla` is a TLA+ model of one resting order's hold: the engine matching part of it, the taker's settlement and the fill consumer writing that fill, every path that closes the order, the sweep that pays a fill written but not paid and retries the close it held up, and an amend that lowers the quantity. The TLC model checker tries every order of those steps, crashes, ledger refusals and redeliveries included, against seven rules:

- **NoReleaseOfOwed**: money held for an order is never released while the engine has matched part of it and that fill is not settled (#8560).
- **NoReleaseOfResting**: nor while the engine still rests that part of the order on the book.
- **Conservation**: the hold, what was released (by the close and by an amend) and what fills drew always add up to the original hold.
- **PaysOnce**: a fill draws from the hold once, however often it is redelivered.
- **PaidBeforeClose**: an order closes only once every fill written for it is booked on the ledger (#12402).
- **EveryFillPaid**: once everything has gone quiet, a fill the engine printed has been paid.
- **HeldCloseFinished**: once everything has gone quiet, an order the engine took off with a fill written is closed, so its hold is not left behind.

## Run it

```
services/svc-trade/model/check.sh
```

It needs Java 11 or later (`java` on the PATH, or `JAVA=/path/to/java`). It downloads the TLA+ tools pinned to v1.7.4 by URL and SHA-256 into `~/.cache/intafaced-tla`. It exits 0 only when the code passes every rule and each broken variant below fails on the rule it breaks. It takes about 2 minutes (2 m 7 s on the box), the download included.

| Run                              | What                                                                                 | Expected                           |
| -------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------- |
| `code-cancel-mass-stp`           | a person's cancel, cancel all, a self-trade pull                                     | no error (371,908 distinct states) |
| `code-expiry-sweep`              | a person's cancel, an expiry or IOC remainder, the operator's reconcile              | no error (371,908 distinct states) |
| `code-amend`                     | a person's cancel and an amend by one, hold 2: the amend lands before the fill       | no error (145,473 distinct states) |
| `code-amend-after-fill`          | the same with a hold of 3: the amend can come after the fill was matched             | no error (784,379 distinct states) |
| `broken-mass-skips-guard`        | cancel all finalizes without the engine's remainder, the #8560 bug                   | NoReleaseOfOwed violated           |
| `broken-no-fill-key`             | a fill posts without its `trade.fill:<id>` key                                       | PaysOnce violated                  |
| `broken-sum-ignores-rows`        | the release ignores fill rows already written, and does not wait for them to be paid | NoReleaseOfOwed violated           |
| `broken-close-skips-paid-check`  | finalize closes while a written fill is not booked (no `assertFillsPaid`)            | PaidBeforeClose violated           |
| `broken-sweep-skips-unpaid`      | the sweep does not pay a fill the ledger refused while the bus redelivered it        | EveryFillPaid violated             |
| `broken-sweep-skips-held-closes` | the sweep does not retry the close the unpaid fill held up (no `retryHeldCloses`)    | HeldCloseFinished violated         |
| `broken-amend-skips-fill-wait`   | the amend does not wait for a matched fill to be written (no `isAmendAheadOfFill`)   | NoReleaseOfResting violated        |
| `broken-amend-release-unkeyed`   | the amend's retry posts its release again instead of reading its version's key       | NoReleaseOfResting violated        |

The hold is 2 and the fill 1 (`H = 2`, `Q = 1`), with two redeliveries (`R = 2`), as before. The amend runs with a hold of 3 because with 2 a quantity-down amend can land only before the fill. `broken-sum-ignores-rows` takes out the paid wait too: since #12402 that wait alone also stops the release of a fill's slice, because a paid fill has already left the hold account the release is capped by. `broken-amend-skips-fill-wait` takes out only the wait in `amendOrder`: the second check, in `applyNativeAmendHold`'s first transaction, does not stop the release alone, because the quantity it writes is built from the fills written when the amend listed the order.

## What it covers

Each step in the model names the code it stands for. A change to any of these is a change to the model's subject: rerun the check, and if the code now does something the model does not, change the model to say what the code does before trusting a pass.

| Model step                                                        | Code                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FinLock`, `FinGuard`, `FinSum`, `FinPot`, `FinPost`, `FinStatus` | `services/svc-trade/src/spot/trade-service/holds.ts` `finalize` (the row lock, the engine-remainder check, `remainingHold`, the capped release under `order.release:<id>:0`, the status write) and `CancelEvidence`; `remainingHold` subtracts what an amend released (`holdLeft`, `services/svc-trade/src/spot/order-holds.ts`)                                   |
| `FinPaid`                                                         | `services/svc-trade/src/spot/trade-service/fill-booking.ts` `assertFillsPaid`, called by `finalize` under the row lock: a fill written but not booked on the ledger refuses the close (`trade.fill_unpaid`)                                                                                                                                                        |
| `SettleStart`, `SettleRow`, `SettlePost`, `CrashS`                | `services/svc-trade/src/spot/trade-service/fills.ts` `applySubmitResult` → `settleOutcome` → `settleFill` (the fill row, then `tradeFill` under its fill key, then `stampBooked`); a ledger refusal throws and leaves the row written but not paid                                                                                                                 |
| `FC`, `Redeliver`                                                 | `services/svc-trade/src/spot/trade-service/events.ts` `settleFillEvent`                                                                                                                                                                                                                                                                                            |
| `CC`, `CCStart`                                                   | `services/svc-trade/src/spot/trade-service/events.ts` `releaseOnCancelEvent`                                                                                                                                                                                                                                                                                       |
| `SW`, `SwPay`, `SwClose`, `Calm`                                  | `services/svc-trade/src/spot/trade-service/fill-booking.ts` `sweepUnbookedFills` (pays each fill written but not paid through `settleFillEvent`) and `retryHeldCloses` (closes an open order with fills, all paid, from its stored `engine_left_qty`), run on a schedule by `services/svc-trade/src/spot/hold-unknown-sweep-jobs.ts`                               |
| `A`, `AList`, `AEngine`                                           | `services/svc-trade/src/spot/trade-service/order-change.ts` `amendOrder` (the engine's remainder, `committedFillQty`, `isAmendAheadOfFill`, the engine amend with the expected remainder)                                                                                                                                                                          |
| `AQty`, `ALock`, `APost`, `ARow`, `ACrash`                        | `services/svc-trade/src/spot/trade-service/order-change.ts` `applyNativeAmendHold` (its first transaction: the wait for the fill and the new `qty`; its second: the release under `order.release:<id>:<version>`, read back by `bookedAmendReleasesThrough` on a retry, and `amend_released`)                                                                      |
| `EngineCancel`, `WriteLeft` for `user`                            | `services/svc-trade/src/spot/trade-service/order-change.ts` `cancelOrder` (`engine_left_qty`, the first answer only)                                                                                                                                                                                                                                               |
| ... for `mass`                                                    | `services/svc-trade/src/spot/trade-service/order-change.ts` `massCancelOrders`                                                                                                                                                                                                                                                                                     |
| ... for `stp`                                                     | `services/svc-trade/src/spot/trade-service/fills.ts` `settleOutcome`, a cancellation in a submit's answer                                                                                                                                                                                                                                                          |
| ... for `expiry`                                                  | `services/svc-trade/src/spot/ioc-place.ts`, `services/svc-trade/src/spot/gtd-gtt-place.ts`, `services/svc-trade/src/spot/option-place.ts`, their `settleOutcome` wrappers                                                                                                                                                                                          |
| ... for `sweep`                                                   | `services/svc-trade/src/spot/trade-service/reconcile.ts` `reconcileOrder`, a live order the engine cancels                                                                                                                                                                                                                                                         |
| `FinPost`, `SettlePost` keys                                      | the release key `order.release:<id>:<seq>` and the fill key `trade.fill:<id>`, built by svc-ledger's recipe door (`crates/svc-ledger/src/posting/recipe_door.rs` `order_hold`, `trade_fill`); its TypeScript copy `packages/ledger-client/src/recipes/index.ts` (`orderHoldRelease`, `tradeFill`) is held to it by `crates/svc-ledger/tests/post_recipe_parity.rs` |
| `Match`                                                           | the engine's book (`crates/svc-matching/src/book/order_book.rs` `match_order`), one serial book per market                                                                                                                                                                                                                                                         |

The same race on the real services, with a real Postgres: `services/svc-trade/src/spot/hold-release-race.pg.test.ts`, one test per closer.

Not covered: OCO parents (`finalizeOcoWhenNoLegLive`, `services/svc-trade/src/spot/oco-cancel.ts`; their own check is `ocoExecutionSettled`, and the sweep's OCO branch in `retryHeldCloses` closes on it), the hold-unknown paths (`never_on_engine`), paper markets, the reconcile's engine-miss branch, an order the fill completes (`finalizeIfComplete`: with one fill of 1, only an amended order fills whole, and the model leaves its hold open), an amend that raises the quantity (`services/svc-trade/src/spot/qty-up-amend.ts`), and a second fill. A full fill whose settlement is still on its way shows no fill row there, so `finalize`'s `engineMissSighted` releases only on a miss first sighted the owner's floor ago with no listing since, and only while `trade.fills` still show no fill; the model has no clock, so that wait is proven by `services/svc-trade/src/spot/engine-miss-release.pg.test.ts`, not here. For the same reason the sweep's minimum age (`POST_IN_FLIGHT_BOUND_SECONDS`) is modelled as running only once every other handler has stopped (`Calm`), and the ledger never refuses the sweep's own post for good: a fill it still cannot pay is an alert there (`unpaid`), not a step here.

The amend releases without `assertFillsPaid`. The model shows that is safe within its bounds: the amend's release is figured from the fills written, so a written fill's slice stays held whether it is paid or not, and `isAmendAheadOfFill` waits for a matched fill to be written first.

## Last confirmed

Against the code at commit `d15b6f3b43` (intafaced #13651, on `fix/13651`), 6 Dec 2026: #12402's paid wait and sweep, a ledger refusal of the fill's post, and the quantity-down amend (`check.sh`, TLC 1.7.4, Java 21: every run as expected).

**Out of date since**: nothing known.

CI's Model check reruns `check.sh` on every change to svc-trade or a file the table names, and its plan fails when a file or name in the table above is gone (`tooling/ci/model-check.mjs`); whoever changes what a covered step does updates the model and this line.

## Extending it

A new closer is a new name in `Closers` and a `LeftOf` entry for the remainder it passes. A new rule is a new invariant in the `ALL` line of `check.sh`, together with a broken variant shown failing on it. A violation's trace is the order of events for a failing test.

## Changing it

Run `check.sh` once before you change a covered function or the model, and keep the result: a pass then only says the old description still holds. Update the model from the code, never from what makes it pass; when the code breaks a rule, that is a finding. A rule changes only when the promise changes on purpose: the PR gives the old wording, the new wording and the evidence in the change (a doc comment, a test or the commit message). Keep the bounds unless the change makes them wrong, and name any bound you reduce in the PR. The model's update goes in the same PR as the code change. The method in full: [`create-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/create-formal-verification-skill/SKILL.md) and [`maintain-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/maintain-formal-verification-skill/SKILL.md).
