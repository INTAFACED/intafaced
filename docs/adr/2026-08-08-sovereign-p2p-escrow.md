# ADR: Sovereign P2P escrow (S-A3)

Owner: `@shehzad002`. `SovereignEscrow.sol` is separate from custodial P2P escrow (`2026-08-04-p2p-escrow-and-dispute-law.md`); the platform never holds the asset and is never an eligible arbiter. No platform moderator: after dispute plus window anyone may call `settleTimeout`, executing only the `TimeoutDisposition` fixed at `open`.
