# ADR: integrating the vendored exchange platform

Later: custody (OWNER 226), in part. The member_wallet projection and the disabling of the 25 customer money controllers apply when the custodial layer is switched on; the rest holds at launch.

**Status:** Accepted 2026-07-31, Option B. Decision owner: repo owner (directed).

## Decision

`ledger.*` is the only book; there is no second book to reconcile.

1. `member_wallet` is a read-only projection of `ledger.*`. Nothing in Java writes it.
2. The 25 money controllers are disabled at the door, not rewritten in place and not left reachable.
3. The four `MemberWalletDao` mutators (`increaseBalance`, `decreaseBalance`, `freezeBalance`, `thawBalance`) are hard-banned by `vendor-java-money-scan.mjs`, which also gates entity-based balance writes.

## Traps

- `custody-scan` is a Protocol Plane gate and does not read Java or `vendor/`. Java dual-book rules belong to `vendor-java-money-scan.mjs` and `dual-book-door-scan.mjs`; do not widen `custody-scan`.
- A third write route exists: mutating a managed `MemberWallet` entity, which Hibernate flushes to `member_wallet` at commit with no `UPDATE` to grep for. It is gated by `vendor-java-money-scan.mjs`.
- `member_wallet` is `decimal(18,8)` and `ledger.accounts.balance` is `numeric(38,18)`. Any amount crossing between them truncates at 8 places, so widen the column wherever value crosses.
- The vendored repo has no database schema. Tables come from `ddl-auto=update`, so apply `db_patch.sql` and `member_wallet_trigger.sql` only after Hibernate has built the schema; mounting them at `docker-entrypoint-initdb.d` kills the container.
- Do not pin the vendored README's end-of-life infrastructure versions (MySQL 5.5, Redis 3.2, MongoDB 3.6, Kafka 2.2.1). Expect driver and schema work on newer versions.
- The tree has 31 committed `.jar` binaries that cannot be verified. Replace them with declared Maven coordinates, or remove them, before anything touches real value.

## Precondition

`01_wallet_rpc` handles private keys for BTC/ETH/USDT/EOS and has not been read. A security review of the vendored Java is a precondition of adoption. Nothing in `01_wallet_rpc` touches a chain holding value until it is done. No scan substitutes for it.
