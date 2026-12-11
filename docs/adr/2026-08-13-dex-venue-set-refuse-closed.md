# ADR: dex venue set (D26-P0-03)

- Owner decision (repo owner, 2026-08-13): the platform quotes only venues the owner has published. The shipped set is empty and an empty set answers `dex.quote.no_venue_available` (503), never a cached price or fake book.
- Publishing `DEX_EXTERNAL_VENUES`, `INDEXER_VENUE_ADDRESS` and the CLOB contracts, and allowing internal-book as a production quote source, are owner or operator actions on a durable host (Nitro), not PRs.
- Agents must not commit a venue URL, slug or partner name to env examples or source, treat the 2026-08-03 probe as a production publish, or mark `socket.dex-venue-set` or `dex.quote-router` Done.
