# ADR: pay rails and the PSP socket (D-S-10)

Accepted 2026-08-04, owner decision. Merchant money and chargebacks posted on our ledger apply only when the custodial layer is on (OWNER 226); the rest holds at launch.

- `socket.psp-partners` is a commercial relationship (sponsor bank, acquiring BIN); no library closes it. We do not adopt Hyperswitch; do not re-litigate. Doctrine line 755: no third-party connectivity library in the money path. Hyperswitch connectors depend on its Rust domain models, so only a process boundary integrates them, and it supplies no sponsor bank or BIN.
- `crypto-native` is the day-one rail, not a card placeholder. Extend `RailAdapter` (partial capture, void, next-action, dispute) before any card adapter; a chargeback recipe in `packages/ledger-client` must exist before any rail reports a dispute.
- `RailMode` must distinguish absent from sandbox (or say in the type why not); sandbox is never reported live. No rail claims a capability its posture cannot back.
- Owner only: any PSP or acquiring relationship; reopening Hyperswitch; pointing a rail at real money (Class X); whether `svc-pay` is human-locked or reclaimed (`tooling/ci/unreported-suites.mjs`, `tooling/ci/gates.mjs` still say human-locked); whether landing #346 closes `pay.gateway`.
