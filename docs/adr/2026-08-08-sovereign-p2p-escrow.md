# ADR: Sovereign P2P escrow (S-A3)

Owner: `@shehzad002`.

Sovereign escrow (`SovereignEscrow.sol`) is a different product from custodial P2P escrow (`docs/adr/2026-08-04-p2p-escrow-and-dispute-law.md`). The platform never holds the asset, and there is no handoff from ledger escrow.

There is no platform moderator. At `open`, parties fix an immutable `TimeoutDisposition`; after dispute plus window anyone may call `settleTimeout`, which executes only that disposition. The optional `arbiter` is user-elected; the platform is never eligible.
