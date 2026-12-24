# ADR: Recovery looks the key up first and books it at any age; no expiry yet

Custody, in part: recovery of customer loan, earn, transfer, withdrawal and liquidation posts is about the custodial layer, which left the code on 23 December 2026 and waits in git at the tag `before-purge-2026-12-22` (project-state decision PR #5488); the rest holds at launch.

1. Look the key up first (`getTxByKey`); if booked, adopt it at any age, never re-post. If not booked, re-send on the original key and terms, except where a price is needed: re-check it first (loan draw) or fence it (liquidation rung). The ledger never forgets a booked key, so a re-send never double-books; any expiry would be a consent and price-staleness rule, not a duplicate guard.
2. A release that assumes the key is dead (abandoning a pending loan releases collateral) waits 7 minutes after the last post attempt, on the bank database clock. That is strong evidence, not proof: check svc-ledger health (no posting backlog, no long `pg_stat_activity` sessions) before every abandon.
3. A definite refusal during recovery is final. An unknown outcome is never written as `rejected`.
4. A late draw landing after `ops.abandonPendingLoan` released the collateral leaves the borrower the principal and the collateral: a platform loss. The abandon consumes its action approval before calling the service, so a `bank.loan_attempt_too_recent` refusal spends it; get a new one to retry.
5. A pending card settlement blocks the opposite kind: a reversal must not release a hold a capture may already have spent.
6. A definite ledger refusal deletes a pending earn claim: left pending, it would book later with nobody's current yes.

An expiry for customer-authorised intents is the owner's call. Customer copy never promises a time limit.
