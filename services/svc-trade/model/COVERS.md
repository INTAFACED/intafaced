# The OneHold model: what it checks and what it covers

`OneHold.tla` is a TLA+ model of one resting order's hold: the engine matching part of it, the taker's settlement and the fill consumer writing that fill, and every path that closes the order. The TLC model checker tries every order of those steps, crashes and redeliveries included, against four rules:

- **NoReleaseOfOwed**: money held for an order is never released while the engine has matched part of it and that fill is not settled (#8560).
- **Conservation**: the hold, what was released and what fills drew always add up to the original hold.
- **PaysOnce**: a fill draws from the hold once, however often it is redelivered.
- **EveryFillPaid**: once everything has gone quiet, a fill the engine printed has been paid.

## Run it

```
services/svc-trade/model/check.sh
```

It needs Java 11 or later (`java` on the PATH, or `JAVA=/path/to/java`). It downloads the TLA+ tools pinned to v1.7.4 by URL and SHA-256 into `~/.cache/intafaced-tla`. It exits 0 only when the code passes every rule and each broken variant below fails on the rule it breaks. It takes about 20 seconds (18 s on the Mac, 21 s on a GitHub runner), the download included.

| Run                       | Closers in play                                                         | Expected                           |
| ------------------------- | ----------------------------------------------------------------------- | ---------------------------------- |
| `code-cancel-mass-stp`    | a person's cancel, cancel all, a self-trade pull                        | no error (278,602 distinct states) |
| `code-expiry-sweep`       | a person's cancel, an expiry or IOC remainder, the operator's reconcile | no error (278,602 distinct states) |
| `broken-mass-skips-guard` | cancel all finalizes without the engine's remainder, the #8560 bug      | NoReleaseOfOwed violated           |
| `broken-no-fill-key`      | a fill posts without its `trade.fill:<id>` key                          | PaysOnce violated                  |
| `broken-sum-ignores-rows` | the release ignores fill rows already written                           | NoReleaseOfOwed violated           |

## What it covers

Each step in the model names the code it stands for. A change to any of these is a change to the model's subject: rerun the check, and if the code now does something the model does not, change the model to say what the code does before trusting a pass.

| Model step                                                        | Code                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FinLock`, `FinGuard`, `FinSum`, `FinPot`, `FinPost`, `FinStatus` | `services/svc-trade/src/spot/trade-service/holds.ts` `finalize` (the row lock, the engine-remainder check, `remainingHold`, the capped release under `order.release:<id>:0`, the status write) and `CancelEvidence`                                                                                                                                                |
| `SettleStart`, `SettleRow`, `SettlePost`, `CrashS`                | `services/svc-trade/src/spot/trade-service/fills.ts` `applySubmitResult` → `settleOutcome` → `settleFill` (the fill row, then `tradeFill` under its fill key)                                                                                                                                                                                                      |
| `FC`, `Redeliver`                                                 | `services/svc-trade/src/spot/trade-service/events.ts` `settleFillEvent`                                                                                                                                                                                                                                                                                            |
| `CC`, `CCStart`                                                   | `services/svc-trade/src/spot/trade-service/events.ts` `releaseOnCancelEvent`                                                                                                                                                                                                                                                                                       |
| `EngineCancel`, `WriteLeft` for `user`                            | `services/svc-trade/src/spot/trade-service/order-change.ts` `cancelOrder` (`engine_left_qty`, the first answer only)                                                                                                                                                                                                                                               |
| ... for `mass`                                                    | `services/svc-trade/src/spot/trade-service/order-change.ts` `massCancelOrders`                                                                                                                                                                                                                                                                                     |
| ... for `stp`                                                     | `services/svc-trade/src/spot/trade-service/fills.ts` `settleOutcome`, a cancellation in a submit's answer                                                                                                                                                                                                                                                          |
| ... for `expiry`                                                  | `services/svc-trade/src/spot/ioc-place.ts`, `services/svc-trade/src/spot/gtd-gtt-place.ts`, `services/svc-trade/src/spot/option-place.ts`, their `settleOutcome` wrappers                                                                                                                                                                                          |
| ... for `sweep`                                                   | `services/svc-trade/src/spot/trade-service/reconcile.ts` `reconcileOrder`, a live order the engine cancels                                                                                                                                                                                                                                                         |
| `FinPost`, `SettlePost` keys                                      | the release key `order.release:<id>:<seq>` and the fill key `trade.fill:<id>`, built by svc-ledger's recipe door (`crates/svc-ledger/src/posting/recipe_door.rs` `order_hold`, `trade_fill`); its TypeScript copy `packages/ledger-client/src/recipes/index.ts` (`orderHoldRelease`, `tradeFill`) is held to it by `crates/svc-ledger/tests/post_recipe_parity.rs` |
| `Match`                                                           | the engine's book (`crates/svc-matching/src/book/order_book.rs` `match_order`), one serial book per market                                                                                                                                                                                                                                                         |

The same race on the real services, with a real Postgres: `services/svc-trade/src/spot/hold-release-race.pg.test.ts`, one test per closer.

Not covered: OCO parents (`finalizeOcoWhenNoLegLive`, `services/svc-trade/src/spot/oco-cancel.ts`; their own check is `ocoExecutionSettled`), the hold-unknown paths (`never_on_engine`), paper markets, and the reconcile's engine-miss branch. A full fill whose settlement is still on its way shows no fill row there, so `finalize`'s `engineMissSighted` releases only on a miss first sighted the owner's floor ago with no listing since, and only while `trade.fills` still show no fill; the model has no clock, so that wait is proven by `services/svc-trade/src/spot/engine-miss-release.pg.test.ts`, not here.

## Last confirmed

Against the code at commit `4ebebd61dd` (intafaced #8563, on `main` at `c0d0e611ee`), 16 Nov 2026.

**Out of date since** (read against `a5d7dad289`, 5 Dec 2026; the model is not yet changed for either):

- #12402, stricter than the model: `finalize` also refuses while a written fill is not booked on the ledger (`assertFillsPaid`, `services/svc-trade/src/spot/trade-service/fill-booking.ts`), a guard `FinGuard` lacks; `retryHeldCloses` retries `finalize` from the stored `engine_left_qty`, as `CC` does; `sweepUnbookedFills` replays `settleFillEvent` after the redelivery budget `R` runs out, and the model's `SettlePost` has no transient ledger refusal to retry. A pass still holds for the paths the model has.
- Amend, not proven: an amend that lowers the quantity releases part of the hold while the order is open, under `order.release:<id>:<v>` (`applyNativeAmendHold`, `services/svc-trade/src/spot/trade-service/order-change.ts`; hardened in #12468), without `assertFillsPaid`. It is a second release path the model lacks and "Not covered" did not name, so a pass says nothing about NoReleaseOfOwed or Conservation for an order that was amended.

CI's Model check reruns `check.sh` on every change to svc-trade or a file the table names, and its plan fails when a file or name in the table above is gone (`tooling/ci/model-check.mjs`); whoever changes what a covered step does updates the model and this line.

## Extending it

A new closer is a new name in `Closers` and a `LeftOf` entry for the remainder it passes. A new rule is a new invariant in the `INVARIANTS` line of `check.sh`, together with a broken variant shown failing on it. A violation's trace is the order of events for a failing test.

## Changing it

Run `check.sh` once before you change a covered function or the model, and keep the result: a pass then only says the old description still holds. Update the model from the code, never from what makes it pass; when the code breaks a rule, that is a finding. A rule changes only when the promise changes on purpose: the PR gives the old wording, the new wording and the evidence in the change (a doc comment, a test or the commit message). Keep the bounds unless the change makes them wrong, and name any bound you reduce in the PR. The model's update goes in the same PR as the code change. The method in full: [`create-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/create-formal-verification-skill/SKILL.md) and [`maintain-formal-verification-skill`](https://github.com/cursor/plugins/blob/93b916d/pstack/skills/maintain-formal-verification-skill/SKILL.md).
