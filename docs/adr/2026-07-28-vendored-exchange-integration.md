# ADR: integrating the vendored exchange platform

Accepted 2026-07-31, Option B, repo owner (directed). Later: custody (OWNER 226), in part: member_wallet projection and the 25 disabled money controllers apply when the custodial layer is on.

- `ledger.*` is the only book. `member_wallet` is a read-only projection; the 25 money controllers are disabled at the door; the four `MemberWalletDao` mutators are hard-banned by `vendor-java-money-scan.mjs`.
- `custody-scan` does not read Java or `vendor/`; do not widen it. A managed `MemberWallet` entity mutation flushes to `member_wallet` at commit with no UPDATE to grep, so `vendor-java-money-scan.mjs` gates it.
- `member_wallet` is decimal(18,8), `ledger.accounts.balance` numeric(38,18): crossing amounts truncate at 8 places.
- The vendored repo has no schema (`ddl-auto=update`): apply `db_patch.sql` and `member_wallet_trigger.sql` only after Hibernate built it; mounting them at `docker-entrypoint-initdb.d` kills the container.
- 31 committed `.jar` binaries are unverifiable: replace with Maven coordinates or remove before anything touches real value. Do not pin the vendored README's end-of-life versions.
- Precondition of adoption: a security review of the vendored Java; `01_wallet_rpc` (private keys) touches no chain holding value until it is done. No scan substitutes.
