# The vendored exchange UI: what to take, and what to leave

Later: custody (OWNER 226), in part. The ledger as book of record for customer balances applies when the custodial layer is switched on.

**Status:** Assessment. Decision is the repo owner's. Superseded in scope by [`2026-08-03-retire-apps-web-port-to-vue-shell.md`](2026-08-03-retire-apps-web-port-to-vue-shell.md), which chose the vendored Vue shell as the sole surface.

- The Vue front-end stack is dead: Vue 2.5.2, vue-resource, iview 3.1, jQuery, node-sass 4.9.0 (does not build on Node 22), webpack 3.
- Take the product surface (flows, layouts, states, copy). Use `packages/market-data` for realtime, not STOMP.
