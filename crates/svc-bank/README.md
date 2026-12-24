# svc-bank

The bank behind the beta's money screens: balances and activity, spaces and shared pots, transfers and schedules, saving, adding money, one virtual card, and the partner bank's TEST stand-ins. Loans, the card programme, cash-outs, business teams, bills, requests, sends abroad and the API for outside programs wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5485), and so do the postings to customers' balances in our own ledger (project-state decision PR #5488).

`src/door/calls.rs` lists every call the bank answers, `src/door/jobs.rs` its timed jobs, and `src/errors_table.rs` its refusal codes. All three are edited by hand.

- It holds no balance, and moves money only at the partner bank. One posting is left: the recovery claim's `bankTransfer` (`src/partner_account/ledger.rs`), through svc-ledger's `postRecipe` door. A person whose money no partner holds is refused. `DATABASE_SSL=true` refuses to start.
- Money out (send to another person, card unfreeze or issue) needs a fresh approval consumed at svc-identity. `BANK_STEP_UP_MONEY_OUT=off` only in `APP_ENV=dev` or `test`; elsewhere `required` at boot, and without `IDENTITY_URL` it refuses `bank.step_up_unavailable`. Sending out to a wallet and changing the address book need `trade:withdraw`, which identity gives only after a second factor; with `INTAFACED_BETA_SHORTCUT_CONFIRM=skip` (the beta, TEST money only) the person's own signed-in session does it with `bank:write`, and a key or a sub-account still can't.
- Every `ops.*` mutation changing an owner value consumes an identity-issued approval (two founders for some); without `IDENTITY_URL` it refuses `action_approval.identity_unwired`.
- A blank owner value (fee, rate, limit, period, sanctions list, term, batch size) refuses with its own code (`bank.sorter_terms_unset`, `bank.joint_unset`, `bank.destination_sanctions_unset`, `bank.personal_transfer_fee_unwired`, `rail.bank`, ...); none is invented.
- TEST stand-ins refuse outside dev and test. With `BANK_TEST_PARTNER_WRITES=tools` (hosted beta) a session never funds or switches its own TEST partner (`bank.test_partner_tools_only`); only the stack's tools, via signed loopback `POST /test-partner/fund` and `/set`.
- svc-bank subscribes to no event. Job doors answer 401 unsigned before any flag check, then 503 for the job's switch, 400 `bank.validation_failed`.
- No tRPC batching. The kit's matcher reads the `u` flag only for code points, `\p{Cc}`, `\P{Cc}`; it reads no other `u`-mode escape.
