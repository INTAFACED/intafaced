# ADR: house commission authority (D26-P0-10)

Later custody (OWNER 226), in part: customer-balance settlement and stake/slot burn apply when the custodial layer is on.

- Owner decision (repo owner, 2026-08-13): the marketplace commission is only the owner-published `MARKET_HOUSE_COMMISSION_BPS` on the host; no in-repo default or compose `:-0`. Unset refuses (`market.commission_not_configured`); explicit `0` is an owner decision, silence is not zero.
- Agents never seed a non-zero rate or treat `0` as a default.
