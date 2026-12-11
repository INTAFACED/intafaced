# svc-support

Support desk for `ops.support`. No ledger posts, no balances, no refund money path: refunds are requests only.

## API

tRPC under `/trpc` (edge mounts `/api/support`); procedures and scopes are in `src/`.

- Every state change writes its `support.ticket_events` row in the same transaction. Claims lock the ticket row before writing the trail's `fromStatus`.
- `accountState` READS svc-identity per request and takes no `userId` (the id comes off the ticket, so `support:ops` is not a platform-wide account lookup). It is never a local projection. An unreachable identity plane answers `unread`, never an invented `active`.
- Escalation citations are `{kind, ref, sha256 digest}`, never a copy of what was read (§10 keeps documents out). There is no `amount` field anywhere.
- No SLA: queue rows carry `timingKind: score_not_promise`, `sla: false`, never `eta` / `dueAt` / `slaMinutes`. Describing support timing to a user needs an owner ruling (DIRECTION §8 item 9).
- The first-reply target (`responseTargetsSave`) is blank and off until a lead sets it. The customer is shown none of it.
- The ticket owner never sees agent-set properties or `waitingOn`; `ticket_properties` and `ticket_lifecycle` sit beside the ticket. Their facts are written just after the ticket write, so a crash between the two leaves them stale until the next reply or status change.
- Desk configuration (`macroSave`, `setContactChannels`, `setAttachmentSettings`, `setHelpCentre`, `responseTargetsSave` and the like) needs a staff lead plus a second-person identity action approval until `support:admin` exists.
- Owner values, blank by default and never defaulted in code: `STAFF_HEARTBEAT_WINDOW_SECONDS`, `SUPPORT_ALL_GROUPS_ROLES`, `SUPPORT_BULK_CAP`, `SUPPORT_CHAT_RATE_LIMIT` with `SUPPORT_CHAT_RATE_WINDOW_SECONDS`, `SUPPORT_KB_SEGMENT_CAP`, `SUPPORT_VERIFICATION_ATTEMPTS`, the attachment limits, the contact channels and the macro shortcode minimum. A lead can add themselves to any group, so group scope limits agents, not leads.
- `INTERNAL_SERVICE_SECRET` is required and the service refuses to boot without it: a desk that started anyway would report every account as unread, indistinguishable from every account being unreadable.
- Attachments: production wires no store or scanner, so every attach refuses `support.attachment_store`. The `local-test-*` adapters boot only when `APP_ENV` is exactly `dev` or `test`.
- Balance disclosure gate (RC-support-public-01, J-support-public-20 #2): the refusal is `support.verification_checks_required`; the spec calls it `support.disclosure_checks_missing`, and the journey test on main wins. A check is proved by the service that owns the fact, never by the operator. No owner door exists yet, so every check and read refuses `support.disclosure_unwired`; none is added here. Only a sha256 digest of the value is stored, never the value.
- Merging duplicates (`mergeTickets`) is irreversible.
- Per-segment help article visibility is not built: who is in a segment is svc-identity's answer, and the desk keeps no second customer table.

## Migrations

```bash
DATABASE_URL=postgres://svc_support:svc_support@localhost:5433/intafaced pnpm --filter @intafaced/svc-support db:migrate
```

## Events

One subject, `intafaced.support.ticket.resolved`, on the `support` stream. A failed publish keeps its `support.rating_requests` row and never fails the status change. Other ticket moves stay in-process.

## Ledger

None. This service never calls `packages/ledger-client`.
