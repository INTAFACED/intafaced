# ADR: retire `apps/web`, port the terminal into the Vue shell

Accepted 2026-08-03, owner decision, stated and confirmed; settled, do not re-litigate.

> **`apps/web` retires. The terminal ports.** The vendored Vue shell at `vendor/upstream-exchange/05_Web_Front` becomes the sole product surface.

- A masthead health badge ported from `platform-status.tsx` must refresh on an interval or not be ported (`App.vue` mounts once per session, so a probe-once badge stays green through an outage). Reject a PR adding one without a refresh loop.
- `tracker.mjs` checks `requires` only when `status === 'done'`: `web.shell` and `web.terminal` (at `Exchange.vue`) must be repointed, and `web.shell`'s `requires` names this ADR, not the shell directory (brand scan, #741).
- The doctrine (`INTAFACED_DEFINITIVE_BUILD.md` §5.3, INTAFACED/project-state `product/`) wins on ambiguity and names the vendored shell.
- `apps/web` is recoverable from tag `apps-web-retired-2026-08-04` (deleted 2026-08-04, 59 files).
- Owner-gated: wallet-RPC security review scope and owner, and running `01_wallet_rpc` against real value.
