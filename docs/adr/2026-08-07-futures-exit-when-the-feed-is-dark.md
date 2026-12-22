# ADR: futures exit when the feed is dark

Custodial layer only (OWNER 226): off at launch. Decision owner: repo owner.

- A trader may always stop being exposed: a close with no usable mark returns a `closing` position, not an error. It accrues no funding or loss, is skipped by liquidation, and settles at the first usable mark. Profit is never paid on an unusable mark.
- Settling a `closing` position at an adjudicated price is not built. If it is, only a human may do it, never a tick or worker, after the feed passes `liquidationMaxAgeSeconds`, with the price and author recorded (owner decision, 2026-08-15).
- The dark-feed alert horizon is unset by the owner: no constant, no reuse of `liquidationMaxAgeSeconds`, no auto-alert or settle.
