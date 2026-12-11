# ADR: pay rails and the PSP socket (D-S-10)

Accepted 2026-08-04, owner decision.

- `socket.psp-partners` is a commercial relationship (sponsor bank, acquiring BIN), not a code gap. No library closes it. We do not adopt Hyperswitch; do not re-litigate it.
- Doctrine line 755: no third-party connectivity library in the money path.
- `crypto-native` is the day-one rail; it is not a placeholder for cards.
- Extend `RailAdapter` (partial capture, void, next-action, dispute) before writing any card adapter.
- A chargeback recipe must exist in `packages/ledger-client` before any rail reports a dispute.
- `RailMode` must distinguish absent from sandbox, or state in the type why it may not. Sandbox is never reported as live at any layer.
- No rail claims a capability its posture cannot back.
- Merchant money posting on our ledger applies only when the custodial layer is on (OWNER 226).

## Needs the owner

- Any PSP or acquiring relationship.
- Reopening the Hyperswitch question.
- Pointing any rail at real money (Class X).
- Whether `svc-pay` is human-locked or reclaimed (`tooling/ci/unreported-suites.mjs` and `tooling/ci/gates.mjs` still say human-locked).
- Whether landing #346 closes the `pay.gateway` row or leaves it reclaimed-wip.
