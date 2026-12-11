# ADR: TWAP overdue slices — the interval is the promise

Accepted 2026-08-08. Later custody (OWNER 226): the ledger-balance part of the done bar applies when the custodial layer is switched on; the rest holds at launch.

A TWAP never places more than one slice per `sliceIntervalMs`, however overdue. Overdue slices are neither dropped nor compressed: they extend the schedule, and slice due times are re-derived from the resume instant, not `startedAt`.

- A resume reports the new projected end time.
- A resume that would more than double the original duration is refused with its own code and the projected end time. The 2x is a ratio of the order's own duration, deliberately not a new constant.
- A tick outage is recorded on the parent and is distinguishable from a user pause.

Done bar:

1. No two child orders of one parent are placed less than `sliceIntervalMs` apart, proven by resuming a parent many intervals overdue.
2. Total quantity placed equals the requested quantity, asserted on ledger balances and placed quantity.
3. A resume returns a projected end time that differs from the original after a pause.
4. A resume over 2x the original duration is refused.
5. A tick outage is distinguishable from a pause, tested with no user call.
6. A test asserts `startedAt` is no longer the basis, through the public resume path, not a comment.

Still owner-only: whether a tick outage notifies the trader (`v22.alerts` is not built). Algos beyond TWAP stay out (D-S-04).
