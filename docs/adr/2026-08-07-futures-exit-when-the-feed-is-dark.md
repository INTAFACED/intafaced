# ADR: futures exit when the feed is dark

Late layer (OWNER 226). Amends `2026-08-05-futures-risk-and-mark-law.md`. Decision owner: repo owner.

- A trader may always stop being exposed: a close with no usable mark returns a `closing` position, not an error. It accrues no funding or loss, is skipped by liquidation, settles at the first usable mark; profit is never paid on an unusable mark.
- Operator settlement at an adjudicated price (PKT-C7, 2026-08-15): a human only, never a tick or worker; price and author recorded, missing field refuses.
- The dark-feed alert horizon is unset by the owner: no constant, no reuse of `liquidationMaxAgeSeconds`, no auto-alert or settle. The profit account is still the owner's.
