# ADR: retire `apps/web`, port the terminal into the Vue shell

**Status:** Accepted 2026-08-03. Owner decision, stated and confirmed. Decision owner: repo owner.

> **`apps/web` retires. The terminal ports.**
>
> The vendored Vue shell at `vendor/upstream-exchange/05_Web_Front` becomes the sole product surface.

This is settled. Agents and engineers implement it; they do not re-litigate it. There is no second surface.

## Rules

- A masthead health badge ported from the old `platform-status.tsx` must refresh on an interval, or not be ported. `App.vue` mounts once per session, so a probe-once badge stays green through a total outage. Reject any PR that adds one without a refresh loop.
- `tooling/scripts/tracker.mjs` checks `requires` paths only when `status === 'done'`, so a `wip` row can point at a deleted path with nothing red. `web.shell` and `web.terminal` must be repointed (`web.terminal` at `Exchange.vue`); `web.shell`'s `requires` names this ADR, not the shell directory (brand scan, #741).
- The doctrine (`INTAFACED_DEFINITIVE_BUILD.md` §5.3, in INTAFACED/project-state `product/`) wins on ambiguity, so it names the vendored shell, not `apps/web`.

## Recovery

`apps/web` was deleted on 2026-08-04 (59 files). The tree is pinned at the annotated tag `apps-web-retired-2026-08-04`:

```
git show apps-web-retired-2026-08-04:apps/web/src/lib/money.ts   # any single file
git checkout apps-web-retired-2026-08-04 -- apps/web             # the whole directory back
```

## Open

The wallet-RPC security review's scope and owner, and any decision to run `01_wallet_rpc` against real value, remain owner-gated.
