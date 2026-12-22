# apps/admin — Operator Console

The §14.6 surface: kill-switch and config console (Next.js 15 App Router).

- No money logic: never imports `@intafaced/ledger-client`. Flags, jurisdiction rules and access come from `packages/config`; use `effectiveRuleFor()` for a region's rule (hand-recomposing it showed a blocked region open, #11456).
- Nothing cached (`force-dynamic`): a stale kill-switch board is worse than none. Strings are not i18n-keyed, a deliberate deviation from §14.4 listed on the DoD gate's manual sign-off block.
- Every state-changing control: request, a different founder approves, the owning service spends the approval once, the page re-reads state. The request carries a reason (12 to 500 characters) and the exact phrase (`KILL <module>`, `RE-ENABLE <module>`, `FREEZE LEDGER`, `UNFREEZE LEDGER`); the approver's console recomputes the hash of what they read.
- A badge advances only when a 2xx body shows the state asked for. Undo is the same flow. Pay halts: one founder sets, a second different founder clears. Identity is never offered a kill.
- The run step uses the static operator credential, so the edge audit names it; the founders and reason are in identity's approval record and the console log line.
- `src/lib/ops-desk/catalog.ts` names every figure a service cannot give; it is never zeroed. Every desk action needs two founders.
- Deployment: `ADMIN_ORIGIN` is the exact HTTPS origin, `ADMIN_SESSION_SECRET` is 32 random bytes in canonical base64url from the secret store, never committed. Ingress must preserve `Host`, overwrite `X-Forwarded-Proto` with one `https`, and block direct access to the Next listener; `X-Forwarded-Host` is ignored. Every request needs a current founder entitlement, active session and live MFA; mutations also need the exact `Origin` and CSRF nonce. Trade and merchant controls report unavailable until deployed; a UI receipt is not enforcement. No authority is cached; a revoked founder can still sign out.
- svc-edge may set `EDGE_KILL_STATE_PATH` to keep incident kills across a restart on one host; multi-edge state remains §13. Runbook: `docs/runbooks/OPS-KILL-SWITCH-RUNBOOK.md`.
- `packages/config` traps: `resolveAll()` gives no reason (`src/lib/flag-state.ts` re-asks `isEnabled()`); `checkAccess()` returns `requiredTier` only on denial; `market` and `indexer` have no flag, so no kill switch covers them.
- This tool holds only what a launch needs. The pages of features the beta hides (project-state decision PR #5314) and the staff tools no launch step uses are in git at the tag `before-purge-2026-12-22`. So are the texts of J-ops-console-01 #8 and #10, J-ops-console-03 #6 and #7, and J-charts-desk-19 #1 and #4, which are off the journey list (project-state decision PR #5344).
