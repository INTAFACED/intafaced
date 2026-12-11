# ADR: P2P escrow and disputes — a timer is not a moderator

> Later: custody (OWNER 226). INTAFACED holds no customer money at launch, so this applies when the custodial layer is switched on.

Accepted 2026-08-04 (owner decision, D-S-08). Code cites this file (`SovereignEscrow.sol`, `p2p-service.ts` Decision 5).

## Decisions

1. This ADR governs custodial escrow only (Fiat Plane, permanently). Contract escrow is a different product on the Protocol Plane (`protocol.escrow`, owner shehzad002), not a migration of this one; nothing hands off.
2. A dispute outcome is a human decision, recorded and reviewable. The deadline escalates (SLA breach, alert, queue priority) and re-arms; it never settles or moves value. (Owner ruling, 2026-08-04: the timer is out of adjudication entirely; `backstop_resolve` auto-refund must go.) `p2p_trades_live_has_deadline_ck` stays. The moderation path needs: `disputes.list` ordered by deadline (index `p2p_disputes_open_idx`); evidence readable on `get` and `list`; a scope a real session can hold (`admin:compliance` currently has no holder, asserted in `packages/auth/src/auth.test.ts`); a record of who ruled, when, on what evidence.
3. `trades.take` echoes the seller's method id in its refusal, an unlogged confirm/deny oracle. (Owner ruling, 2026-08-04: either redesign it as an intentional, logged, non-abusive probe, or close it; unlogged method-id fingerprinting may not stand.) A refusal describes only objects the caller may see (`2026-08-04-authority-and-refusal-shape.md`). Forbid empty `methods` on new offers; existing ones refuse at take.
4. Length caps do not bound regex runtime (`(a+)+b` blocked the event loop 8.9 s). (Owner ruling, 2026-08-04: a real fix is required; operator trust is not the control.) Use an RE2-class engine, a linearity check at registration, or a hard timeout. Also: registration must check the anchored form that runs (`anchored(pattern)` breaks on a trailing escaped `\$`), and the DB does not back the caps (`toSchema` casts `row.fields` unvalidated).
5. P2P has no erase path; `blueprint.erase` covers no p2p table. (Owner ruling, 2026-08-04: P2P erase is required; stage if needed, not "never / only blueprint".) Say it is not built; never imply blueprint's erase covered it.

## Refuse cases

- Dispute at deadline, moderation unreachable: escalate and hold.
- Take against a method the seller does not hold: refuse without distinguishing why, and access-log it.
- Permanent settlement-ledger post failure: surface it (a bare `catch` discards it today and `escrowIntegrity()` will not flag it).

## Owner

- Owner only: sign-off on making `admin:compliance` holdable (widens a scope, DIRECTION §3 carve-out).
- Owner only: P2P erase scope and staging order (a legal question first).
- Sovereign escrow is a new product on Shehzad's board.
