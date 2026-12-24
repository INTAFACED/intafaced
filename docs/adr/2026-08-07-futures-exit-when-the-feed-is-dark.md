# ADR: futures exit when the feed is dark

The custodial layer and our own futures left the code on 23 December 2026 and wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5488); the names below are of that code. Decision owner: repo owner.

- A trader may always stop being exposed: a close with no usable mark returns a `closing` position, not an error. It accrues no funding or loss, is skipped by liquidation, and settles at the first usable mark. Profit is never paid on an unusable mark.
- Settling a `closing` position at an adjudicated price is not built. If it is, only a human may do it, never a tick or worker, after the feed passes `liquidationMaxAgeSeconds`, with the price and author recorded (owner decision, 2026-08-15).
- The dark-feed alert horizon is unset by the owner: no constant, no reuse of `liquidationMaxAgeSeconds`, no auto-alert or settle.
