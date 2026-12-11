# ADR: A liquidation shortfall is serialised first, then booked to the insurance fund

Custody (OWNER 226): this applies when the custodial layer is switched on, not to the launch build.

- Never book a shortfall to the insurance fund while a trader can still withdraw, reduce leverage or close into the same rung: the fund would pay for money the trader took out. Margin outflows and closes are refused while a rung is live or the position is parked; funding is never blocked (the payee is owed).
- Settlement and liquidation must never share a dated position: a position with a live or parked rung is not handed to settlement, and an expired dated position is not rated for a new rung. A position parked on an expired dated contract waits for an operator.
- Margin mode is isolated only; the trader never loses more than the position's margin. Charging a trader's other balances is rejected.
- Before a `ladderPolicy` is published: batch or limit the per-tick pot read (one ledger balance per open position per tick does not scale), and know that a ledger outage stops all liquidation (the pot read throws, every position is `errored`).
- Phase 2 (not built): a partial rung's insurance draw is bounded by `g + c_est` (the gap plus the bankrupt remainder's deficit), all or nothing; if the fund cannot cover it, book pot-only with `lossShort` and do not park.
- Owner decisions, not taken: a liquidation clearance fee into the insurance fund is Nitro's decision (DIRECTION §3); ADL or socialised loss is blocked on the owner-unset D5 numbers.
- The insurance fund target size (D4) and the owner's publication of the D3 ladder table stay owner-open under the existing ADRs; this decision does not need them.
