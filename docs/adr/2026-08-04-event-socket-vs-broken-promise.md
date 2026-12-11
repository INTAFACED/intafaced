# ADR: an unconsumed event is a socket only when nothing was promised

Accepted 2026-08-04, owner decision (D-S-13).

- An unconsumed event is a socket only when nothing depends on its consumer; it is a defect when a user or operator already believes something the missing consumer must deliver. Class A and Class C may be sockets (C: gap disclosed in code at every misleading surface); Class B (promise with no delivery) may not.
- `event-wiring` prints every Class B each run; pre-existing ones are pinned in `CLASS_B_AWAITING_A_DECISION` (named decider, release condition). A new Class B, or a pinned entry reclassified, resolved, reworded or deleted, fails. Never delete a socket entry to pass.
- "Wired" means mounted from the service entrypoint with a bus constructed. No surface shows a value derived from an unconsumed event (no XP total or rank while `xpEarned` is unconsumed).
- Owner only: XP surfaces hidden or shown-as-incomplete; any new money-moving event subject; `crewMemberCreated` consumers (open: svc-agents calls its subscriber from `index.ts` and svc-academy gets a bus, or the owner rules the consumers not owed).
