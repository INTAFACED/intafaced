# ADR: TWAP overdue slices — the interval is the promise

Accepted 2026-08-08. Later custody (OWNER 226): the ledger-balance part applies when the custodial layer is on.

- Never more than one slice per `sliceIntervalMs`; overdue slices extend the schedule, due times re-derive from the resume instant, not `startedAt`. A resume reports the projected end; one over 2x the original duration is refused with its own code (a ratio, not a constant). A tick outage is distinguishable from a user pause.
- Done bar: spacing, total quantity on ledger balances, projected end, 2x refusal, outage vs pause, and `startedAt` not the basis, each tested through the public resume path.
- Owner-only: whether a tick outage notifies the trader. Algos beyond TWAP stay out (D-S-04).
