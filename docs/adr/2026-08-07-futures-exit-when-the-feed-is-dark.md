# ADR: futures exit when the feed is dark

Late layer (OWNER 226). Amends `2026-08-05-futures-risk-and-mark-law.md`. Decision owner: repo owner.

- A trader may always stop being exposed. Refusing to price a position is not a reason to refuse to release it. Valuing (platform acts on trader) with no mark refuses; releasing (trader asks) with no mark freezes.
- A close with no usable mark, losing ones included, returns a `closing` position, not an error.
- `closing` is entered only by a trader's close request that found no usable mark. It accrues no funding or mark-driven loss, is skipped by the liquidation tick, and is visible as `closing` with its reason. A retried close returns the same position.
- It settles at the first usable mark through the ordinary payout bound and the armed deviation breaker. Profit is never paid on an unusable mark. Marks are never accepted from the caller.
- Operator settlement of a `closing` position at an adjudicated price (PKT-C7, 2026-08-15): a human adjudicates, never a tick, scheduler or worker; the adjudicated price (decimal string) and its author are recorded on the row, and a missing field refuses.
- The dark-feed horizon (hours before frozen positions become a timed operator alert) is unset by the owner. Do not pick a constant or reuse `liquidationMaxAgeSeconds` or any other clock; refuse auto-alert scheduling until the owner names the hours. No timer, default or N-hour constant may alert or settle frozen positions; they stay an operator problem, and only a human may settle one at an adjudicated price if the feed never returns.
- Which account funds realised profit is still the owner's (see the parent ADR).
