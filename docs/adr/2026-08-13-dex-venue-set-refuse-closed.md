# ADR: dex venue set (D26-P0-03)

- Owner decision (repo owner, 2026-08-13): only owner-published venues are quoted; the shipped set is empty and answers `dex.quote.no_venue_available` (503). Publishing venues, contracts and internal-book as production source are owner or Nitro host actions, not PRs.
- Agents never commit a venue URL, slug or partner name, or mark `socket.dex-venue-set` or `dex.quote-router` Done.
