# ADR: an unconsumed event is a socket only when nothing was promised

Accepted 2026-08-04 (owner decision, D-S-13).

- An unconsumed event is a socket only when nothing depends on the consumer existing. It is a defect when a user or operator already believes something the missing consumer would have to deliver.
- Class A (record ahead of its reader) and Class C (consumer owned by a claimed, locked or unstarted service, gap disclosed at every surface a user could be misled) may be sockets. Class B (a promise with no delivery) may not.
- `event-wiring` reports the classes separately and prints every Class B on every run. Pre-existing Class B is pinned by the hand-written `CLASS_B_AWAITING_A_DECISION` list (named decider, written release condition) and does not fail. A new Class B, or a pinned entry silently reclassified, resolved, reworded or deleted, fails.
- Never delete a socket entry to make the gate pass.
- Every socket declares its class. Reclassifying B to C needs the disclosure in code, not in the reason field.
- "Wired" means mounted: reachable from the service entrypoint, and the service constructs a bus. A subscriber nothing imports does not close a socket.
- No surface shows a value derived from an event nobody consumes (no XP total or rank while `xpEarned` is unconsumed).
- Agents may disclose Class C gaps and strengthen the gate's detection without asking.

## Owner

- Owner only: whether XP surfaces are hidden or shown-as-incomplete while `xpEarned` is unconsumed.
- Owner only: any new event subject that moves money.
- Owner only: the `crewMemberCreated` consumers. Open. Closing it means svc-agents calling its subscriber from `index.ts`, and svc-academy either growing a bus connection or the owner ruling the two consumers are not owed and the description being rewritten.
