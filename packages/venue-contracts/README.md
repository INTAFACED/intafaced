# @intafaced/venue-contracts

Shared types, wire codecs, and pure helpers for user-owned trading venues (`UserVenue`, intents, wire encoding, funding annualisation, position netting, entry/exit checks, and agent caps).

- Money fields stay scaled `Amount` (`bigint`) in memory and decimal strings on the wire (`user-venue-wire.ts`).
- Legacy CEX adapter interfaces and dead helpers were retired under `project-state decision PR #5314` (preserved in git at tag `before-purge-2026-12-25`).
