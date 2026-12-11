# svc-academy (Rust)

The Academy, ported from the deleted TypeScript service (`services/svc-academy`, in git history).

`src/door/calls.rs`, `errors_table.rs`, `schemas.json` and the parity fixtures were recorded from the TypeScript and are now the reference: change a call in these and the Rust together. Their recorders were deleted with the TypeScript.
Calls that consume an approval but are not flagged approval-gated in the table (`createSeason`, `revokeCert`, `grantCertException`) call `access::approval_precheck` themselves.
Port a slice by matching `ctx.call.path` in `src/slices/<slice>.rs` and running `WIRE_REPLAY_SLICE=<slice> cargo test -p svc-academy --test it -- wire_replay:: --nocapture` (`WIRE_REPLAY_STRICT` fails while it owes an answer). `tests/db_pg.rs` and `tests/lobbies_pg.rs` need Postgres (`TEST_DATABASE_URL_ACADEMY` or `TEST_DATABASE_URL`, name ending `_test`); `REQUIRE_POSTGRES=1` makes a missing one fail.
