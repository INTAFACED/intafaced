# svc-academy (Rust)

The Academy, ported from the deleted TypeScript service (`services/svc-academy`; read it in git history). Compose runs it from its own image after the one-shot `svc-academy-migrate`.

## The door

Every call is one row of `src/door/calls.rs`. `src/door/mod.rs` answers in the TypeScript's order: find the call and check its method; for a scoped call, authenticate, check the scope and the region; read and check the input; for an approval-gated call, check the operator and the approval ids; then the slice answers. A guarded call turns a refusal into its answer by `src/door/errors_table.rs`; an unguarded one answers a 500 with the refusal's own words.

`calls.rs`, `errors_table.rs`, `schemas.json` and the parity fixtures were recorded from the TypeScript and are now the reference: change a call in these files and the Rust together. The recorders (`scripts/record-*.mjs`) exit 2, with nothing to record from.

## Porting a slice

Match `ctx.call.path` in `src/slices/<slice>.rs`, then run the replay, which prints each answer the slice still owes:

```sh
WIRE_REPLAY_SLICE=<slice> cargo test -p svc-academy --test it -- wire_replay:: --nocapture
WIRE_REPLAY_STRICT=<slice> cargo test -p svc-academy --test it -- wire_replay:: # fails while <slice> owes any answer
```

Calls that consume an approval but are not flagged approval-gated in the table (`createSeason`, `revokeCert`, `grantCertException`) call `access::approval_precheck` themselves, as the TypeScript handler did.

## Tests

`cargo test -p svc-academy`. `tests/db_pg.rs` and `tests/lobbies_pg.rs` need a Postgres (`TEST_DATABASE_URL_ACADEMY` or `TEST_DATABASE_URL`, an admin database whose name ends in `_test`); without one they skip, and with `REQUIRE_POSTGRES=1` they fail.
