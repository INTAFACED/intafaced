# ADR: adopt the vendored product, keep our ledger

Accepted 2026-08-02, owner decision, stated and confirmed; settled, do not re-litigate. Depends on `2026-07-28-vendored-exchange-integration.md`. Later: custody (OWNER 226), in part: the ledger as the place customer balances live, the redirected money controllers and wallet RPC custody apply when the custodial layer is on; the rest holds at launch.

> **Yes for the product. No for the book.** Take their shell, screens, OTC and admin workflows, business logic and wallet RPC as the starting point. Keep our ledger as the single place balances live, and have their money controllers call it through an adapter instead of writing `member_wallet`.

- Controllers reaching `MemberWalletService` / `MemberTransaction` / `MemberWalletDao` keep their logic; only the balance write is redirected to `ledger-client` through an adapter. Reward mints with no ledger recipe were deleted; a new entry in the ungated grade of the `vendor-java-money-scan.mjs` ratchet means a new ungated mint.
- `01_wallet_rpc` (private keys): security review is a precondition of adoption; until done and addressed it touches no chain holding real value (testnet is fine).
- A user-facing app appears in compose or carries a written `# no-deploy:` reason (`workspace-sync` check 7).
- Owner-gated: the security review's scope and performer, and running `01_wallet_rpc` against real value.
