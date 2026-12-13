# The vendored exchange UI: what to take, and what to leave

Assessment; decision is the repo owner's. Superseded by `2026-08-03-retire-apps-web-port-to-vue-shell.md`. Later: custody (OWNER 226), in part: the ledger as the book of record for customer balances applies when the custodial layer is on; the rest holds at launch.

- Its Vue stack is dead (node-sass 4.9.0 does not build on Node 22): take flows, layouts, states and copy; use `packages/market-data` for realtime, not STOMP.
