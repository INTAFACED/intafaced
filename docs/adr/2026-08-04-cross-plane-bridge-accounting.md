# ADR: cross-plane bridge accounting — the window cannot be closed, so it must be bounded

Accepted 2026-08-04, owner decision (D-S-12); settled. Accounting law only; chain side is Shehzad's (S-D7 / S-B5). Custody (OWNER 226): applies when the custodial layer is on.

> **A crossing cannot be one posting; bound the window, name who is exposed, define the reversal. `totalsByAsset` returning zero is not evidence supply is conserved across planes.**

`totalsByAsset` nets to zero by construction and cannot see a chain mint; only `-balance(treasury/bridge:<chain>, asset)` against on-chain supply would, and nothing computes it. `svc-protocol` and `svc-indexer` may not depend on the ledger (test-enforced). The cross-plane reconciler (`2026-09-18-cross-plane-reconciler.md`) is the first deliverable; no crossing is enabled before it runs.

1. The obligation lives on `treasury/bridge:<chain>/<asset>` (`bridgeBoundary()`); no new account class. A bridge is not svc-pay's crypto rail: it moves the same asset between two representations whose sum must be conserved, not value to an external counterparty.
2. Two keyed postings, `bridge.<direction>.hold:<crossingId>` then `.settle:` or `.reverse:`; business keys, never clock or UUID; define the reversal first.
3. Exposure is the platform's, never the user's; no spendable balance reflects value that left.
4. Chain state is authority; under the confirmation threshold the answer is `pending`, never `settled`. Never use `svc-protocol` events (no finality) as input; use `svc-indexer`. A ledger post failing after a chain credit retries from chain state, never re-credits from memory.
5. Attestation is a §13 socket (verb `'attested'` reserved in `packages/events/src/subject.ts`); until designed a crossing is operator-gated or does not run. Absent or sub-quorum attestation refuses the crossing, never falls back to one observation.
6. Reorg orphaning a credited log: keyed reverse, forward key not reusable. Chain credit fails after ledger debit: reverse, platform carries the loss on the treasury seam. Reconciler cannot read a side: halt crossings; divergence: halt and freeze. Replay of a settled id: idempotent no-op, tested.

- Done bar: both paths tested including a crash between legs; confirmation depth a named number with a reason; reorg reversal proven on a forked chain.
- Owner only: registering the bridge as a human blocker (X1); attestation design and signer set; confirming `jurisdiction.ts` `bridge: OPEN_FULL`; any go-live (X1, plausibly X3). Chain representation and rail choice are Shehzad's.
