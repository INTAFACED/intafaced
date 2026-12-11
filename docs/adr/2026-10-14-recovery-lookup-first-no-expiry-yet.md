# ADR: Recovery looks the key up first and books it at any age; no expiry yet

Custody (OWNER 226), in part: the recovery of customer loan, earn, transfer, withdrawal and liquidation posts applies when the custodial layer is switched on.

Rule for every recovery path:

1. Look the key up first (`getTxByKey`). If booked, adopt it at any age (record the booked transaction, never re-post). The ledger never forgets a booked key, so a re-send cannot double-book.
2. If not booked, re-send on the original key and terms, except where a price is needed: re-check it first (loan draw) or fence it (liquidation rung).
3. A release that assumes the key is dead (`abandonPending` releasing collateral) waits 7 minutes after the last post attempt, on the bank database clock (25 s caller deadline + 300 s signed-call skew + 15 s statement timeout + 60 s idle-in-transaction limit). This is strong evidence, not proof: an overloaded ledger can hold an accepted post longer. If a late draw lands after an abandon, the borrower keeps the principal and gets the collateral back. So check svc-ledger health (no posting backlog, no long `pg_stat_activity` sessions) before every abandon. The 7 minutes holds only once svc-ledger runs the 60 s `idle_in_transaction_session_timeout`.
4. A definite refusal during recovery is final. An unknown outcome is never written as `rejected` (the DCA convert port still reports a timeout as a typed refusal).

Not built, each its own decision:

- A `validUntil` fence for price-dependent system posts (liquidation rungs: the mark's observed time plus 60 s). The ledger must echo what it enforced so mixed versions stay safe.
- Expiry for customer-authorised intents (repay, earn deposit, collateral top-up, pay withdrawal hold): hours, not minutes, with customer-app journal changes. Nitro's call. A short expiry on a loan repayment would work against the borrower, and the customer app keeps the request id stable across uncertain outcomes.
- Customer copy never promises a time limit: "We're confirming this. You won't be charged twice."
- Open follow-up: earn `resumePending` can delete the claim after the customer's same-id deposit commits, leaving a stake with no position.
