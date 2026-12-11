# ADR: algo execution — a schedule is not a position, and progress is not a fill

**Accepted 2026-08-04, owner decision (D-S-04).** Amended 2026-08-14: VWAP/POV may run from the non-seeded fill-tape volume series and refuse when it is empty. Icebergs stay out.

> **An algo order is a schedule that emits child orders. It is not an order, it does not hold a position, and it never holds value.**

The parent has no balance, fill or P&L. A user's position after an algo is exactly the sum of its children's fills, never a number the scheduler computed. Settled; implement, do not re-litigate.

Custody (OWNER 226): the parts about ledger recipes and halting on a ledger balance apply when the custodial layer is switched on.

## Rules

- A child order is an ordinary order: same path, risk checks, ownership gates and ledger recipes. No privileged path. A fill's provenance names the parent.
- Value moves only through child fills. No algo reserve, parent-level hold or scheduler account.
- A slice that cannot fill is a recorded miss, shown to the user as attempted versus happened, never a schedule that looks on track.
- Cancel and pause each have exactly one disposition for in-flight children (cancelled, or left to fill), the same every time. Resuming a paused algo does not re-run elapsed slices.
- Reuse the `MarkQuality` / `MarkPolicy` vocabulary of `services/svc-bank/src/loans/prices.ts`; this binds algo ([bank-vertical-law](2026-08-04-bank-vertical-law.md)).
- VWAP/POV: seeded MM volume is excluded. POV `participationBps` is caller-published (1..10000), with no product default.

| Situation                         | Answer                                                    |
| --------------------------------- | --------------------------------------------------------- |
| Market closed or not listed       | Refuse at creation, naming the market                     |
| No liquidity for a slice          | Record the miss, do not fabricate; continue per policy    |
| Price outside the band            | Skip the slice and say so; never widen the band           |
| Mark unusable                     | Halt                                                      |
| Insufficient balance mid-schedule | Halt and state it; never fund from elsewhere              |
| User cancels                      | Children cancelled or allowed to complete, never orphaned |

## Tests required

Parent has no balance-bearing field; an empty book gives zero progress with a stated reason; every refuse case is tested; `fabricated-money-scan` stays at zero.

## Owner only

Icebergs or any hidden-order product; algo on futures (waits on D-S-01); any algo fee or rebate (`DIRECTION` §8 holds every rate); a product-default participation rate.
