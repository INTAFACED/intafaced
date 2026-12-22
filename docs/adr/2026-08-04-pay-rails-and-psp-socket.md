# ADR: pay rails and the PSP socket (D-S-10)

Accepted 2026-08-04, owner decision.

- We do not adopt Hyperswitch or another payment orchestrator; do not re-litigate. A sponsor bank and an acquiring BIN are commercial relationships (`socket.psp-partners`), and no library closes them. No third-party connectivity library goes in the money path.
- `crypto-native` is the day-one rail, not a card placeholder.
- A sandbox rail is never reported as live, and no rail claims a capability it cannot back.
- Owner only: any PSP or acquiring relationship, reopening Hyperswitch, and pointing a rail at real money.
