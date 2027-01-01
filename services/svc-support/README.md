# svc-support

Support desk for `ops.support`: refunds are requests only, no ledger posts or balances.

## API

`src/callers.test.ts` checks public access and customer and desk permissions under project-state decision PR #5314.

- `INTERNAL_SERVICE_SECRET` is required to boot.
- Every state change writes its `support.ticket_events` row in the same transaction.
- No SLA: `timingKind: score_not_promise`, `sla: false`; describing support timing to a user needs the owner's decision. No `amount` field anywhere.
- Owner values, blank and never defaulted: `SUPPORT_ALL_GROUPS_ROLES`, `SUPPORT_COMMENT_CAP`, `SUPPORT_VERIFICATION_ATTEMPTS`.
- Balance disclosure (RC-support-public-01, J-support-public-20 #2): refusal is `support.verification_checks_required` (journey test on main wins over the spec's name); no owner door exists, so checks refuse `support.disclosure_unwired`; add none. Only a sha256 digest is stored.
- A request about money stays open: a case file already stored with the reason `money_request` keeps it from being resolved or closed. Nothing writes new case files.
- Once any desk group exists, agents see only their groups' tickets and ones assigned to them, ungrouped ones only for a lead, and roles in `SUPPORT_ALL_GROUPS_ROLES` see every group (others read as not found); a lead can join any group, so scope limits agents, not leads.
- Internal notes never reach the ticket owner; agent-set `ticket_properties` reach them only as `priority` and `ticketType`, where `customerSees` allows.

## Events

One subject, `intafaced.support.ticket.resolved`; a failed publish keeps its `support.rating_requests` row and never fails the status change. A trigger writes that row on the first resolve only, so the customer is asked once.

## Ledger

None.
