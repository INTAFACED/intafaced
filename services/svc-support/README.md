# svc-support

Support desk for `ops.support`: refunds are requests only, no ledger posts or balances.

## API

`src/callers.test.ts` checks public access and customer and desk permissions under project-state decision PR #5314.

- `accountState` reads svc-identity per request, takes no `userId`, never a local projection; unreachable answers `unread`, never invented `active`. `INTERNAL_SERVICE_SECRET` is required to boot.
- Every state change writes its `support.ticket_events` row in the same transaction; claims lock the ticket row first.
- No SLA: `timingKind: score_not_promise`, `sla: false`; describing support timing to a user needs the owner's decision. No `amount` field anywhere; escalation citations are `{kind, ref, sha256 digest}`.
- Desk configuration needs a staff lead plus a second-person identity approval until `support:admin` exists.
- Owner values, blank and never defaulted: `STAFF_HEARTBEAT_WINDOW_SECONDS`, `SUPPORT_ALL_GROUPS_ROLES`, `SUPPORT_BULK_CAP`, `SUPPORT_VERIFICATION_ATTEMPTS`, attachment limits, contact channels, macro shortcode minimum.
- An open founder console sends `staffHeartbeat` three times per `STAFF_HEARTBEAT_WINDOW_SECONDS`, and at least once a minute. A browser may run a hidden tab's timers only once a minute, so a window under three minutes can show a working person offline.
- Attachments refuse `support.attachment_store` in production; `local-test-*` adapters boot only when `APP_ENV` is exactly `dev` or `test`.
- Balance disclosure (RC-support-public-01, J-support-public-20 #2): refusal is `support.verification_checks_required` (journey test on main wins over the spec's name); no owner door exists, so checks refuse `support.disclosure_unwired`; add none. Only a sha256 digest is stored.
- `mergeTickets` is irreversible.
- Once any desk group exists, agents see only their groups' tickets and ones assigned to them, ungrouped ones only for a lead, and roles in `SUPPORT_ALL_GROUPS_ROLES` see every group (others read as not found); a lead can join any group, so scope limits agents, not leads.
- Internal notes never reach the ticket owner; agent-set `ticket_properties` reach them only as `priority` and `ticketType`, where `customerSees` allows.

## Events

One subject, `intafaced.support.ticket.resolved`; a failed publish keeps its `support.rating_requests` row and never fails the status change. A trigger writes that row on the first resolve only, so the customer is asked once.

## Ledger

None.
