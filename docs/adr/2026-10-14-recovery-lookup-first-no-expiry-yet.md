# ADR: Recovery looks the key up first and books it at any age; no expiry yet

Custody (OWNER 226), in part: recovery of customer loan, earn, transfer, withdrawal and liquidation posts applies when the custodial layer is on; the rest holds at launch.

1. Look the key up first (`getTxByKey`); if booked, adopt it at any age, never re-post. If not booked, re-send on the original key and terms, except where a price is needed: re-check it first (loan draw) or fence it (liquidation rung).
2. A release that assumes the key is dead (`abandonPending` releasing collateral) waits 7 minutes after the last post attempt, on the bank database clock (25 s caller deadline + 300 s signed-call skew + 15 s statement timeout + 60 s idle-in-transaction limit). That is strong evidence, not proof: check svc-ledger health (no posting backlog, no long `pg_stat_activity` sessions) before every abandon. The 7 minutes holds only once svc-ledger runs the 60 s `idle_in_transaction_session_timeout`.
3. A definite refusal during recovery is final. An unknown outcome is never written as `rejected` (the DCA convert port still reports a timeout as a typed refusal).

Not built, each its own decision: a `validUntil` fence for liquidation rungs (mark's observed time plus 60 s; the ledger must echo what it enforced); expiry for customer-authorised intents, hours not minutes, Nitro's call (a short expiry on a loan repayment works against the borrower). Customer copy never promises a time limit. Open: earn `resumePending` can delete the claim after the customer's same-id deposit commits, leaving a stake with no position.
