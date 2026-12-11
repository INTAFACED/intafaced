# svc-ops

Thin operator surfaces for CRM, team directory, warehouse revenue, projects, and custody tiers. Not a second money book, not payroll, not SaaS, not a key store.

Module id `core-ops`. Edge prefix `/api/ops`. Port `4022`.

Blank analytics replica refuses `ops.warehouse_unwired`; an empty warehouse is empty, never a fabricated `$0`. Team has no compensation field. `/ready` reports legacy warehouse/team `IDENTITY_URL` / `SUPPORT_URL` configuration, never a live probe; process liveness is not a custody claim.

## API

Procedures, scopes and refusal codes are in `src/`. Traps the code does not state:

- `venueEconomics` is `admin:read` (operator-only), deliberately narrower than the spec's `ops:read`.
- Fee revenue and net come from svc-ledger's `feeRevenue`, not the warehouse points. "Collected" fees count only what a venue paid to our builder account (OWNER 288). An unanswered ledger is never read as zero fees. svc-ops may call only two ledger read doors: `feeRevenue` and `reconciliationEvaluations`, plus `txByKey` for staff holds.
- A cost line nobody entered is `not_entered`, never zero; `recordVenueCost` entries are append-only versions and need a two-founder approval, spent only after validation.
- `valuation.prices` answers `published: false` (`valuation.prices_unset`) because which price source to publish is the owner's decision and none is named. `OPS_VALUATION_TEST_PRICES` is TEST-only: svc-ops refuses to start with it outside APP_ENV dev or test, or with NODE_ENV=production.
- `home.config` values (`OPS_HOME_WORK_LIST_CAP`, `OPS_HOME_WORK_LIST_ORDER`, `OPS_HOME_SEARCH_RESULT_CAP`, `OPS_HOME_NOTICE_STRIP_LIMIT`, `OPS_HOME_RECENT_ACTIVITY_LIMIT`) are blank (`null`) until the owner sets them; Home then shows them as unset. A malformed value refuses at boot.

## Events

Alert and restore events go to their outbox tables only; no bus is wired (`/ready` reports `alerts.events: outbox_only`). Subjects are declared in `packages/events/src/catalog.ts`. Staff holds publish no events.

## Ledger

No recipes and no `post`. Staff holds and operator reversals call svc-ledger's `postRecipe`, `txByKey` and `operatorReverse` doors. Revenue reads `queryWarehouseSurface` from `@intafaced/contracts`.

## Staff holds and ledger reversals

- Two founders: release and confirm spend a second founder's approval; the requester alone is refused. A crash after identity spends an approval and before the movement or request row commits makes the retry refuse `action_approval.not_founders`; no value moved, the founders issue a fresh approval. The same limit applies to restore stamps, protocol listing and ledger reversals.
- Owner settings, both blank: `OPS_STAFF_HOLD_CONFIRM_ACCOUNT` (blank: confirm refuses `owner.decision` before any approval is spent) and `OPS_STAFF_HOLD_EXPIRY_MAX_HOURS` (blank: an expiry refuses `ops.hold_expiry_unset`).
- svc-ops must hold svc-ledger grants for the `staffHoldPlace`, `staffHoldRelease` and `staffHoldConfirm` recipes before a keypair-mode ledger accepts its posts.
- A movement in doubt is never re-sent; the tick reads its key from the ledger's book. A `ledger.post_lost` key is re-read every 10 minutes for a day; a post committing later than that is not found. An expiry release the ledger refuses is not retried until another movement on the hold posts; a founder release is the way out.
- At launch the ledger's custody switch refuses customer reversals (`ledger.custody_layer_off`).
- Rollback `0011_protocol_listing.down.sql` refuses while any protocol-listing decision exists.

## Joint restore

`OPS_RESTORE_TARGET` is the owner's storage target and ships blank, so `start` and `finalize` refuse `ops.restore_target_unset`. The test stack takes `OPS_RESTORE_TARGET` and `OPS_RESTORE_ARCHIVE_URL` from `tooling/profiles/test-owner-values/ops.json`; production leaves both blank. `BANK_URL`, `PAY_URL` and `IDENTITY_URL` point at the read doors; the fleet compose sets all three. Bank, pay and identity answer live row counts, not positions as of the cut-off, so `validate`, `preview` and `finalize` compare them only while svc-ledger's posting freeze is on (`/health` `postingEnabled` via `LEDGER_URL`). The kill switches at svc-edge are not read: a write that gets past the freeze makes the check disagree.

## Alert rules

- Reconciliation alerts: `OPS_RECON_ALERT_REPEAT_SECONDS` blank means a repeat is never re-sent (`repeat_unset`). Acknowledged is not green.
- Heartbeat: `OPS_ALERT_HEARTBEAT_MAX_AGE_SECONDS` blank leaves `overdue` null (`ops.heartbeat_window_unset`). Nothing raises an external alert when the beat is overdue yet. `alerts.heartbeat` is a manual test beat and never resets the overdue clock.
- A check that returns no data or errors defaults to `alerting` (fail closed). No alert history retention is set and nothing is pruned.
- Not built: notification groups, delivery and silences (OPS-alerts-02), template groups, create-rule-from-panel, announcing reconciliation alerts as events (OPS-reconciliation-04).

## Capital monitor

Venue reads that fail read "unknown", never 0. The `places` part (OWNER 288) sets each own-funds place the ledger names (a venue builder account, a partner reserve, a treasury wallet) beside the outside figure it is checked against at that read: the venue's record of our builder account, or the partner's reserve report, each with that party's own time. A place no reader reaches (treasury wallets; a venue or partner not connected), a figure in another asset, or a failed read says so in words, never a zero. No venue adapter reports INTAFACED's builder account yet, so only TEST venues exist: `OPS_TEST_VENUE` is `off` (default), `test` or `down`; `test` and `down` refuse to boot outside APP_ENV dev or test, and with `OPS_TEST_VENUE_BUILDER_ACCOUNT` blank svc-ops refuses to start (`ops.capital.builder_account_unset`).

## Durable outreach CRM

- Public capture, resume and answer are POST mutations. The continuation capability is 256 bits, kept in protected client storage, never in a URL, telemetry, logs or an email lookup; email equality supplies no authority. Private CRM access re-checks live founder authority at identity on every request, retries included.
- `outreach.owners` returns the configured ordered pair, Nitro then Phantom; labels are never inferred from email.
- Public abuse limit is 30 requests per source IP per minute. With `OPS_OUTREACH_CONFIG` set and `OPS_TRUSTED_PROXY_CIDRS` blank svc-ops refuses to start (`ops.crm.trusted_proxy_unconfigured`). The outreach overlay gives the edge 172.30.1.10 on the `ops-intake` network and defaults the list to it. Fastify proxy trust stays disabled.
- Acknowledgement email confirms receipt of contact details only. Notify owns the single provider attempt; uncertain acceptance stays `unresolved` and is never blindly resent.
- Document analytics report `disabled/api_access_unavailable`, never zero views.
- Contact merge: email equality only finds candidates. Conflicting platform identities refuse the merge.
- Call and follow-up records are `manually_recorded`; they send nothing.

### Deployment inputs

1. `DATABASE_URL` (ops role) and positive integer `OPS_DATABASE_POOL_MAX`. Missing storage refuses `ops.crm.storage_unconfigured`.
2. `OPS_OUTREACH_CONFIG` JSON: `founders` (two distinct verified UUIDs, Nitro then Phantom), `initialOwnerUserId`, `continuationTtlSeconds` (60-2592000), IANA `timeZone`, `businessWeekdays` (ISO 1-7), `reviewHour`, `reviewMinute`. None is invented. Holidays are not modeled.
3. `IDENTITY_URL`, `INTERNAL_SERVICE_SECRET`, `EDGE_PRINCIPAL_SECRET`.
4. `pnpm --filter @intafaced/svc-ops db:migrate`; append `down` to reverse. Down drops CRM data: back up first.
5. `TEST_DATABASE_URL` ending in `_test` for the PostgreSQL suite.
6. `NOTIFY_URL` and `OPS_NOTIFY_SERVICE_SECRET` (matching notify's `NOTIFY_OPS_SERVICE_SECRET`) activate the outbox worker.

### Retention and erasure

- Approved inactivity period: six calendar months in UTC. Automatic retention is off unless `OPS_OUTREACH_CONFIG.retention` is `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}`; set it only when deploying the approved public policy and its deletion dependencies. Active reviews expire 30 days after review.
- Approved outreach backups have a 30-day maximum lifetime. Before production the owner must configure the correction mailbox, private export destinations and restricted backup operations.
- Erasure: `privacyBegin` needs the exact preview digest. After remote erasure begins there is no rollback; a founder retries with `privacyStatus`. CRM erasure does not delete a platform account, retract sent email, or remove downloaded exports.

### Backup and quarantined restore

1. `pg_dump` custom-format dumps are not encrypted: use an encrypted envelope, restrict the role and destination, and keep credentials in `PGPASSFILE` or the secret system.
2. Keep the latest acknowledged archive generation independently of prospect backups.
3. Restore into a quarantined database with `OPS_OUTREACH_RESTORE_QUARANTINED=1` (startup refuses), notify workers and gateway disabled; apply all migrations. On prod/staging set `DATABASE_URL`, archive URL and bearer, and `OPS_ERASURE_ARCHIVE_MIN_GENERATION` to the retained latest generation, then run `node services/svc-ops/dist/outreach/restore-privacy.js apply-current`. Only dev/test fixtures may use `apply <current-private-file>`.
4. While quarantined, reconcile every original notify erasure UUID and local pending intent, verify erased originals cannot be resurrected, and only then admit traffic or enable mail. An older backup cannot prove post-backup deletions were respected.
5. Reversing the retention migration refuses while system intents exist.

### Erasure archive receiver

`node services/svc-ops/dist/outreach/archive-receiver.js` is a standalone process on an independent OPS-owned PostgreSQL database (`OPS_ERASURE_ARCHIVE_DATABASE_URL`, receiver only; applies `drizzle/archive/0000_archive_receiver.sql`). Never restore it from a prospect backup. OPS and receiver share `OPS_ERASURE_ARCHIVE_URL` (https private ingress) and `OPS_ERASURE_ARCHIVE_SECRET` (32+ characters, distinct from fleet credentials). The receiver also needs `OPS_ERASURE_ARCHIVE_ENCRYPTION_KEY` (unpadded base64url of 32 random bytes, stored apart from backups; rotation needs a maintenance procedure), `OPS_ERASURE_ARCHIVE_TLS_INGRESS=trusted_loopback` and optional `OPS_ERASURE_ARCHIVE_PORT` (default 4122). It binds 127.0.0.1 only; the TLS ingress must forward to it and direct external access must be blocked. A rollback of the whole archive database cannot be detected. Historical completed intents lacking a prepared packet refuse startup recovery: import reviewed historical metadata first. A PREPARED packet is not proof of completed deletion.

### Deploy notes

Admin and svc-ops ship together; the change is forward-only. Once a founder saves a next action, `next_action_changed` rows exist in `ops.crm_activities` and an older svc-ops fails to parse those enquiries; if a rollback is unavoidable, roll back admin and svc-ops together.
