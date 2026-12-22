# svc-bank

The bank: spaces, transfers, cards, earn, loans, ramps, bills, business and the partner bank's TEST stand-ins.

`src/door/calls.rs` and `src/errors_table.rs` are edited by hand.

- It holds no balance: it posts every recipe through svc-ledger's `postRecipe` door, which must list svc-bank (`crates/svc-ledger/src/door/callers.rs`). `DATABASE_SSL=true` refuses to start. Business team, payouts and spend post nothing to svc-ledger: each payment is one instruction to the partner, after the operator's stop and the posting freeze.
- Bank features the beta hides leave this service one at a time and wait in git at the tag `before-purge-2026-12-22`; their tables and rows stay (project-state decision PR #5326). Left so far: the bank API for outside programs.
- Money out (send to another person, business payment, card unfreeze or issue) needs a fresh approval consumed at svc-identity. `BANK_STEP_UP_MONEY_OUT=off` only in `APP_ENV=dev` or `test`; elsewhere `required` at boot, and without `IDENTITY_URL` it refuses `bank.step_up_unavailable`.
- Every `ops.*` mutation changing an owner value consumes an identity-issued approval (two founders for some); without `IDENTITY_URL` it refuses `action_approval.identity_unwired`. Business maker-checker (`business.approve`, `reject`) is `dual-control`.
- A blank owner value (fee, rate, limit, period, sanctions list, term, batch size) refuses with its own code (`bank.sorter_terms_unset`, `bank.rule_terms_unset`, `bank.joint_unset`, `bank.destination_sanctions_unset`, `bank.personal_transfer_fee_unwired`, `bank.split_terms_unset`, `rail.bank`, ...); none is invented.
- TEST stand-ins refuse outside dev and test. With `BANK_TEST_PARTNER_WRITES=tools` (hosted beta) a session never funds or switches its own TEST partner (`bank.test_partner_tools_only`); only the stack's tools, via signed loopback `POST /test-partner/fund` and `/set`. The custodial layer is kept and off (`LEDGER_CUSTODY_LAYER`).
- svc-bank subscribes to no event. Job doors answer 401 unsigned before any flag check, then 503 for the job's switch, 400 `bank.validation_failed`.
- No tRPC batching. The kit's matcher reads the `u` flag only for code points, `\p{Cc}`, `\P{Cc}`; any other `u`-mode escape fails `tests/input_parity.rs`.

## Slices

Each call's slice is named in `scripts/slices.json`.
