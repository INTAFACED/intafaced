# ADR: house commission authority (D26-P0-10)

Later: custody (OWNER 226), in part. INTAFACED holds no customer money at launch; marketPurchase settlement from customer balances and stake/slot burn apply when the custodial layer is switched on.

- Owner decision (repo owner, 2026-08-13): the marketplace commission lives only as owner-published `MARKET_HOUSE_COMMISSION_BPS` on the host, integer bps 0..9999. No in-repo default and no compose `:-0`; the owner number is not in this repo.
- Unset refuses with `market.commission_not_configured` before slot burn and before ledger post. Explicit `0` is an owner decision to take no cut; silence is not zero.
- The cut posts only through `recipes.marketPurchase` to `houseFees(market)`. Crash re-drive uses the claim snapshot, not a live env reread.
- Subscriptions stay `market.subscription_not_built`.
- Agents must not seed a non-zero rate, treat `0` as a default to unblock screens, or edit `commerce-service.ts` or `env.ts` because of this ADR.
