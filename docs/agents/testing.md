# Which tests a change keeps

**A passing test stays only if it guards money, sign-in, permissions, a launch journey or a fault a real person met** (the owner, 22 Dec 2026, project-state decision PR #5314). Any other test may go whole, with nothing in its place. Never remove a failing test to get green.

- Judge a test by the code it runs, not by its name or folder. Rounding, queues, retries and order messages that a balance depends on are money.
- Each money path keeps a test of its failures and an invariant test.
- Custody, identity, sanctions, freezes, the kill switch, secrets, lost data and the merge seal count as money or permissions.
- A journey that isn't in the launch gets its test when its turn comes ([`build-slice.md`](build-slice.md)).

## Proof is not a permanent test

Every fix puts its proof in the pull request: a command that shows the fault, a temporary test, a journey run, a trace, or pictures from before and after. Delete a temporary test before you commit, unless it passes the keep bar. No new test at all is a good result: write `Tests kept: none`. A new or changed check that guards exact amounts, an order sent twice, another person's data, a leaked key or the beta's border to real money has to pass on a good state and fail on a planted fault, on every way in that it closes; then remove the fault. Until the launch no other check needs a planted fault (project-state decision PR #5554).

## The keep bar

Keep a new test, or a new row in a table, only when both are true:

1. It catches a realistic mistake that types, schemas, lint and the tests we have would miss.
2. It guards one of the five things above.

Put a comment just above each kept case: `// Catches: <the regression> (#<bug>, if any); <why types, schemas, lint and existing tests miss it>`.

## What to leave out

- what types or schemas already guarantee, and trivial logic
- tests that only repeat a mock's calls, check that a callback is wired, or print props as static markup
- rare edges whose outcome harms nobody
- wording, order, thresholds, focus and other cosmetic details
- one-off guards against a typo or a null
- scripts for developers and CI: prove those with a planted fault, and put that in the pull request
- a row that takes the same branch as a row you keep

## Extend before you add

When a test already covers the behaviour, add a row or an assertion to it. A single fix almost never needs a new test file. Test at one layer, the lowest that fails on main. When one shared helper fixes several callers, test one of them.

## In review

A request for a test names the realistic mistake, and why types, schemas, lint and the tests we have miss it. A test that fails the bar gets a fix by name: delete it, fold it into an existing case or table, or keep one layer of it.

## What holds the five things where no walk goes

The old app's walks left with its screens (project-state decision PR #5630). These services have no screen in the new app yet, or one that the walks don't open, so their own tests are what holds the five things. None of them goes before a walk or another test proves the same.

| What                                                                                                                                                                                                                 | Held by                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One API key request is one order: a retry, a changed amount, two at once, a lost answer                                                                                                                              | `services/svc-trade/src/venue/user-venue-door.idempotency.test.ts`, `user-venue-door.retry-refused.test.ts`, `user-venue-door.send-once.test.ts`                        |
| An assistant's key only places its own orders: no transfer, withdrawal, payment or other door, also after it was revoked                                                                                             | `services/svc-trade/src/venue/agent-key-confined.test.ts`, `agent-orders.test.ts`, `agent-order-calls.test.ts`, `services/svc-identity/src/auth/developer-keys.test.ts` |
| An assistant stays under its cap, its leverage and its daily loss                                                                                                                                                    | `packages/venue-contracts/src/agent-cap.test.ts`, `services/svc-trade/src/venue/agent-orders.test.ts`                                                                   |
| An own agent runs once and is charged once, in its own account, for its owner only                                                                                                                                   | `crates/svc-agents/tests/{runs_admit_race_pg,metering_pg,own_runs_pg,own_controls_pg,runtime_act_pg}.rs`, `services/svc-trade/src/venue/own-agent-trading.test.ts`      |
| No key without a fresh confirmation or a known permission, its secret shown once, and no key changes a key                                                                                                           | `services/svc-identity/src/auth/developer-keys.pg.test.ts`, `developer-keys.test.ts`, `api-key-step-up.pg.test.ts`                                                      |
| Coins between two people are in the contract or in the ledger, never in both                                                                                                                                         | `services/svc-p2p/src/contract-escrow.money.test.ts`                                                                                                                    |
| Support links and reads only what is that customer's, with their leave for money, and each look is written down; a note for staff never reaches the customer, and a card number or a recovery phrase is never stored | `services/svc-support/src/read-grants.test.ts`, `desk-groups.test.ts`                                                                                                   |
| Support's freeze really locks the account                                                                                                                                                                            | `services/svc-identity/src/auth/trading-restriction-door.pg.test.ts`                                                                                                    |
| A linked chat gets its own person's figures, and a fill once                                                                                                                                                         | `services/svc-notify/src/telegram/desk.test.ts`, `services/svc-trade/src/venue/balance-watch.test.ts`                                                                   |
| What our service watches for a person, a stop, a second leg, a top-up, a lock on profit, is sent once: two workers, a crash, a lost answer                                                                           | `services/svc-trade/src/venue/spot-conditionals.test.ts`, `protections.test.ts`, `auto-top-up.test.ts`, `profit-lock.test.ts`, `venue-algo.test.ts`                     |
| Our fee on a trade is booked once per fill and agrees with the ledger                                                                                                                                                | `services/svc-trade/src/builder-fee/builder-fee.money.test.ts`, `builder-fee-venue-totals.money.test.ts`                                                                |
| The after-quantum account sends only the amount and to the address that were signed, within its day's limit                                                                                                          | `services/svc-protocol/src/pq-account/pq-withdraw.onchain.test.ts`                                                                                                      |
| One wallet belongs to one person, and no confirmation counts for another action, session or person                                                                                                                   | `services/svc-protocol/src/embedded-wallet/embedded.test.ts`, `services/svc-identity/src/auth/security-step-up.pg.test.ts`                                              |
