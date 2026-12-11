# ADR: A liquidation shortfall is serialised first, then booked to the insurance fund

Custody (OWNER 226): applies when the custodial layer is switched on, not to the launch build.

- Never book a shortfall to the insurance fund while a trader can still withdraw, reduce leverage or close into the same rung; margin outflows and closes are refused while a rung is live or parked, funding is never blocked. Settlement and liquidation never share a dated position.
- Before a `ladderPolicy` is published: batch the per-tick pot read, and know a ledger outage stops all liquidation.
- Phase 2 (not built): a partial rung's insurance draw is bounded by `g + c_est`, all or nothing; if the fund cannot cover it, book pot-only with `lossShort` and do not park.
- Owner decisions, not taken: a liquidation clearance fee into the insurance fund is Nitro's decision (DIRECTION §3); ADL or socialised loss is blocked on the owner-unset D5 numbers; insurance fund target (D4) and D3 ladder table stay owner-open.
