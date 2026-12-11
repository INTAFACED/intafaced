# ADR: adopt the vendored product, keep our ledger

Later: custody (OWNER 226), in part. The ledger as the place customer balances live, the redirected money controllers and wallet RPC custody apply when the custodial layer is switched on; the rest holds at launch.

**Status:** Accepted 2026-08-02. Owner decision, stated and confirmed. Decision owner: repo owner. Depends on [`2026-07-28-vendored-exchange-integration.md`](2026-07-28-vendored-exchange-integration.md).

## The decision, in the owner's words

> **Yes for the product. No for the book.**
>
> Take their shell, their screens, their OTC and admin workflows, their business logic, and their wallet RPC as the starting point. Keep our ledger as the single place balances live, and have their money controllers call it through an adapter instead of writing `member_wallet`.

This is settled. Agents and engineers implement it; they do not re-litigate it.

## What this obliges

- Adopt as-is everything that does not write a balance. Do not rebuild these.
- Every controller reaching `MemberWalletService` / `MemberTransaction` / `MemberWalletDao` keeps its controller and business logic. Only the balance write is redirected to `ledger-client` through an adapter.
- `ledger.*` is the single book; `member_wallet` is a read-only projection.
- Reward mints with no ledger recipe to redirect to were deleted, not adapted. A new entry in the ungated grade of the `vendor-java-money-scan.mjs` ratchet means a new ungated mint.
- `01_wallet_rpc` handles private keys. A security review is a precondition of adoption. Until it is complete and its findings addressed, it does not touch a chain holding real value. Running it against a testnet is fine.
- A user-facing app either appears in compose or carries a written `# no-deploy:` reason (`workspace-sync` check 7).

## Open, and owner-gated

The security review's scope and who performs it, and any decision to run `01_wallet_rpc` against real value.
