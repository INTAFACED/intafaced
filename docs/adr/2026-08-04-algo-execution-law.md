# ADR: algo execution — a schedule is not a position, and progress is not a fill

Accepted 2026-08-04, owner decision (D-S-04); settled. Amended 2026-08-14: VWAP/POV may run from the non-seeded fill-tape volume series and refuse when it is empty; icebergs stay out. Custody (OWNER 226): ledger-recipe and balance-halt parts apply when the custodial layer is on.

> **An algo order is a schedule that emits child orders. It is not an order, holds no position, and never holds value.**

- The parent has no balance, fill or P&L; position is the sum of children's fills. A child is an ordinary order (same path, risk, ownership gates, recipes); its fill provenance names the parent. No algo reserve, parent hold or scheduler account.
- A slice that cannot fill is a recorded miss, shown as attempted versus happened. Cancel and pause each have one fixed disposition for in-flight children; resume does not re-run elapsed slices.
- Reuse `MarkQuality` / `MarkPolicy` from `services/svc-bank/src/loans/prices.ts` (see bank-vertical-law). VWAP/POV exclude seeded MM volume; POV `participationBps` is caller-published (1..10000), no default.
- Refuse at creation (naming the market) when closed or unlisted; out-of-band price skips the slice, never widens the band; unusable mark halts; insufficient balance halts and says so, never funded from elsewhere.
- Tests: parent has no balance-bearing field; empty book gives zero progress with a reason; every refuse case; `fabricated-money-scan` stays zero.
- Owner only: icebergs or hidden orders; algo on futures (waits on D-S-01); any algo fee or rebate (`DIRECTION` §8); a default participation rate. Icebergs stay out: a hidden order inferable from engine timing is a false privacy promise.
