# apps/admin — Operator Console

The §14.6 surface: kill-switch and config console. Next.js 15 App Router, hand-scaffolded.

## Doctrine

- No money logic. It never computes a balance, posts an entry, or imports `@intafaced/ledger-client`.
- No duplicated truth: flags, jurisdiction rules and access decisions come from `packages/config`, never a local copy. Use `effectiveRuleFor()` for a region's rule; recomposing it by hand showed a blocked region open (#11456).
- Nothing cached: `force-dynamic` in the root layout. A stale kill-switch board is worse than none.
- Strings are not i18n-keyed: one audience, a deliberate deviation from §14.4, listed on the DoD gate's manual sign-off block.

## Friction is proportional to blast radius

Every state-changing control is: request, a different founder approves, the owning service spends the approval once, then the page reads the state again.

- Request: a reason (12 to 500 characters) and the exact phrase (`KILL <module>`, `RE-ENABLE <module>`, `FREEZE LEDGER`, `UNFREEZE LEDGER`). Identity binds the approval to a hash of that exact request.
- The approver's console recomputes the hash from what they read, so an edited packet cannot get a different request approved. Identity refuses self-approval.
- A badge never advances on its own; a 2xx counts only when the body shows the state asked for.
- Undo is the same flow. The requester can withdraw an unused request; the other founder can reject it.
- Pay halts: setting one is one founder; clearing needs a second, different founder (svc-pay enforces it).
- Identity is never offered a kill: the console needs it to approve the way back.
- The run step uses the console's static operator credential, so the edge's audit names that credential; the founders and the reason are in identity's approval record and the console's log line.

## Module desks

`src/lib/ops-desk/catalog.ts` lists every desk read and every figure it cannot show; a catalogue test fails if a read names a procedure that is not a query in the owning service. What a service cannot give is named, never zeroed. List reads export exactly the rows shown as CSV. The only desk actions are `market.vendor.vet`, `academy.ambassador.appoint/freeze/unfreeze` and `academy.residency.decide`, all through the two-founder flow.

## Founder sessions and deployment

- Set `ADMIN_ORIGIN` to the exact HTTPS origin, `EDGE_URL` to the internal edge base URL, and `ADMIN_SESSION_SECRET` to a canonical base64url encoding of 32 random bytes generated in the deployment secret store; never commit it. Local HTTP only for localhost or 127.0.0.1 with `APP_ENV=dev` or `test`.
- The trusted ingress must preserve the public `Host`, overwrite `X-Forwarded-Proto` with exactly one `https` value, and block direct external access to the Next listener. `X-Forwarded-Host` is ignored. This does not prove TLS; ingress provides it.
- Every protected page and BFF request needs the user's current enabled founder entitlement, active session and live MFA; mutations also need the exact browser `Origin` and the session CSRF nonce. There is no positive authority cache. The former shared proxy-secret header does not authorize the console.
- Trade and merchant controls report unavailable until their services are deployed; a UI receipt is not enforcement.
- Deploy identity founder controls and ops CRM with their migrations and configuration before testing the whole workflow; keep cookie and key values out of logs.
- svc-edge may set `EDGE_KILL_STATE_PATH` so a single host keeps incident kills across a restart; multi-edge state remains §13.
- Operator runbook: [`docs/runbooks/OPS-KILL-SWITCH-RUNBOOK.md`](../../docs/runbooks/OPS-KILL-SWITCH-RUNBOOK.md).

## Traps in `packages/config`

- `resolveAll()` gives no reason; `src/lib/flag-state.ts` derives it by re-asking `isEnabled()` with narrowed contexts.
- `checkAccess()` returns `requiredTier` only on denial.
- `market` and `indexer` have no flag; `tooling/ci/dod-gate.mjs` fails a service whose module id never appears in `flags.ts`, so each is a blocked Definition of Done the day its service lands.

## Founder CRM

- Call invitation, booking and follow-up evidence is labelled manually recorded; those forms send no email. The enquiry-message form queues through the ops outbox and shows no resend button for unknown acceptance.
- Unknown source evidence stays unknown; Papermark Free reports `api_access_unavailable`, never zero.
- Replay confirmation looks only at the most recent 100 audit records; an older one refuses rather than inventing attribution.
- Contact privacy: starting saves an intent and pauses the cluster; one explicit advancement performs one bounded erasure step. Automatic retention stays disabled until the outreach policy is configured. Accepted external email and downloaded exports cannot be recalled.
- Deploy the matching svc-ops service and its outreach migrations first.
