# ADR: cross-plane bridge accounting — the window cannot be closed, so it must be bounded

**Accepted 2026-08-04, owner decision (D-S-12).** Accounting law only; the chain side is Shehzad's (S-D7 / S-B5). Custody (OWNER 226): applies when the custodial layer is switched on. Settled; implement, do not re-litigate.

> **A crossing cannot be one posting. The window between the two legs is unavoidable; bound it, name who is exposed, and define the reversal.**
>
> **`totalsByAsset` returning zero is not evidence that supply is conserved across planes, and must never be cited as such.**

Why: `LedgerClient.post` is the only transaction unit, and a chain credit cannot join a Postgres transaction. `totalsByAsset` nets to zero by construction (`treasury` may run negative), so it cannot see a chain mint. Only `-balance(treasury/bridge:<chain>, asset)` against on-chain supply would, and nothing computes it. `svc-protocol` and `svc-indexer` may not depend on the ledger (test-enforced).

**The cross-plane reconciler is the first deliverable; no crossing is enabled before it runs.** Spec: [2026-09-18-cross-plane-reconciler.md](2026-09-18-cross-plane-reconciler.md).

## Law

1. The obligation lives on `treasury/bridge:<chain>/<asset>` (`bridgeBoundary()`); no new account class.
2. Two keyed postings: `bridge.<direction>.hold:<crossingId>`, then `.settle:` or `.reverse:`. Business keys, never a clock or UUID. Define the reversal before the forward path.
3. The exposure is the platform's, never the user's; no user spendable balance reflects value that has left.
4. Chain state is the authority, not adapter memory. Under the confirmation threshold the answer is `pending`, never `settled`.
5. Never use `svc-protocol` events (published from the first log seen, no finality) as bridge input; consume `svc-indexer`'s reorg-safe source.
6. Attestation is a §13 socket (verb `'attested'` is reserved in `packages/events/src/subject.ts`). Until a design lands, a crossing is operator-gated or does not run.

| Situation                             | Answer                                              |
| ------------------------------------- | --------------------------------------------------- |
| Below confirmation depth              | `pending`; never post settle                        |
| Reorg orphans a credited log          | Keyed reverse posting; forward key not reusable     |
| Attestation absent or below quorum    | Refuse the crossing                                 |
| Ledger post fails after chain credit  | Retry from chain state                              |
| Chain credit fails after ledger debit | Reverse; platform carries loss on the treasury seam |
| Reconciler cannot read a side         | Halt crossings                                      |
| Reconciler reports divergence         | Halt and freeze, as `svc-ledger` does               |
| Replay of a settled crossing id       | Idempotent no-op, proven by test                    |

A bridge is not `svc-pay`'s crypto rail: a bridge moves the same asset between two representations whose sum must be conserved.

## Done bar

Reconciler runs before any crossing; both paths tested including a crash between the legs; confirmation depth is a named number with a written reason; a reorg yields a reversal, proven on a forked chain; no crossing without attestation or an operator gate.

## Owner only

Registering the bridge as a human blocker (X1); the attestation design and signer set; confirming `jurisdiction.ts` `bridge: OPEN_FULL` (full KYC tier) deliberately; any go-live (Class X1, plausibly X3). Chain representation, mint-vs-lock and rail choice are Shehzad's (S-B3 / S-B5 / S-D7 / S-D1).
