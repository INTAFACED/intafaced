# ADR: P2P escrow and disputes — a timer is not a moderator

Accepted 2026-08-04, owner decision (D-S-08). Code cites this file (`SovereignEscrow.sol`, `p2p-service.ts` Decision 5). Later: custody (OWNER 226).

1. Governs custodial escrow only (Fiat Plane); contract escrow is a separate Protocol Plane product (`protocol.escrow`, owner shehzad002).
2. A dispute outcome is a recorded human decision; the deadline escalates and re-arms, never settles or moves value (owner ruling 2026-08-04: `backstop_resolve` auto-refund must go). `p2p_trades_live_has_deadline_ck` stays. Moderation needs: `disputes.list` by deadline (`p2p_disputes_open_idx`); evidence on `get` and `list`; a holdable scope (`admin:compliance` has no holder, asserted in `packages/auth/src/auth.test.ts`); a record of who ruled, when, on what.
3. `trades.take` echoes the seller's method id in its refusal, an unlogged oracle (owner ruling: redesign as intentional, logged, non-abusive, or close it). Refuse without distinguishing why, access-log it (`2026-08-04-authority-and-refusal-shape.md`); forbid empty `methods` on new offers.
4. Length caps do not bound regex runtime (`(a+)+b` blocked the loop 8.9 s); owner ruling: a real fix, not operator trust: RE2-class engine, linearity check, or hard timeout. Registration must check the anchored form that runs (`anchored(pattern)` breaks on trailing `\$`); `toSchema` casts `row.fields` unvalidated.
5. P2P has no erase path; `blueprint.erase` covers no p2p table (owner ruling: P2P erase is required, staged if needed). Say it is not built.

- Permanent settlement-ledger post failure must surface (a bare `catch` discards it; `escrowIntegrity()` will not flag it).
- Owner only: making `admin:compliance` holdable (DIRECTION §3 carve-out); P2P erase scope and order (legal first). Sovereign escrow is Shehzad's board.
