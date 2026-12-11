# svc-bank

The bank: spaces, transfers, cards, earn, loans, ramps, bills, business and the partner bank's TEST stand-ins. Compose builds its image (`Dockerfile`) and runs `svc-bank migrate` once before it (`svc-bank-migrate`).

`scripts/record-door.mjs` stops being runnable with the TypeScript service; the files it wrote are the reference. When it runs it needs `TZ=UTC` and the workspace packages built (`pnpm --filter "@intafaced/svc-bank^..." build`).

## What the calls share

- **svc-bank holds no balance.** It reads balances and history from svc-ledger (`LEDGER_URL`) and posts every recipe through svc-ledger's `postRecipe` door, which must list svc-bank (`crates/svc-ledger/src/door/callers.rs`); svc-ledger builds the entries, never the bank.
- **The database pool has no TLS:** `DATABASE_SSL=true` refuses to start.
- **Step-up on money out:** a send to another person, a business payment, card unfreeze or issue needs a fresh approval consumed at svc-identity. `BANK_STEP_UP_MONEY_OUT=off` is allowed only in explicit `APP_ENV=dev` or `test`; elsewhere `required` is required at boot, and `required` with no `IDENTITY_URL` refuses `bank.step_up_unavailable`.
- **Ops approvals:** every `ops.*` mutation that changes an owner value consumes an identity-issued, action-bound approval (two founders for some); no `IDENTITY_URL` refuses `action_approval.identity_unwired`. Business maker-checker (`business.approve`, `reject`) is a different mechanism (`dual-control`).
- **Owner values stay blank and refuse:** a blank fee, rate, limit, period, sanctions list, term or job batch size refuses with its own code (`bank.sorter_terms_unset`, `bank.rule_terms_unset`, `bank.joint_unset`, `bank.destination_sanctions_unset`, `bank.personal_transfer_fee_unwired`, `rail.bank`, ...). None is invented in Rust.
- **TEST stand-ins** (partner, pay-in, payout, payroll, direct debits, global sends, card issuer, pay-in chain watcher) refuse outside dev and test. On a stack people reach on a public name (`BANK_TEST_PARTNER_WRITES=tools`, the hosted beta) a session never funds or switches its own TEST partner (`bank.test_partner_tools_only`); only the stack's tools do, through the signed loopback `POST /test-partner/fund` and `/set`. The custodial layer is kept and switched off (`LEDGER_CUSTODY_LAYER`).
- **Calls out** are signed as svc-bank. svc-bank subscribes to no event.
- **Job doors** answer 401 unsigned before any flag check, then the job's own switch (503), the body (400 `bank.validation_failed`), and `BankError` as 400.

## Where the port cannot be the TypeScript's

- tRPC batching is not served.
- The kit's matcher reads the `u` flag only as far as svc-bank's patterns need it (code points, `\p{Cc}`, `\P{Cc}`). A schema that adds any other `u`-mode property escape fails `tests/input_parity.rs`.

## Slices

Each call's slice is named in `scripts/slices.json`.
