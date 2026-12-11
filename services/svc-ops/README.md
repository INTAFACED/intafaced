# svc-ops

Thin operator surfaces for CRM, team directory, warehouse revenue, projects and custody tiers: not a second money book, payroll, SaaS or key store.

Module `core-ops`, edge prefix `/api/ops`, port `4022`. A blank analytics replica refuses `ops.warehouse_unwired`; an empty warehouse is empty, never a fabricated `$0`.

## API

- `venueEconomics` is `admin:read`, deliberately narrower than the spec's `ops:read`. Fee revenue comes from svc-ledger `feeRevenue`, counting only what a venue paid to our builder account (OWNER 288); an unanswered ledger is never zero. Ledger read doors: `feeRevenue`, `reconciliationEvaluations`, `txByKey` (staff holds).
- A cost nobody entered is `not_entered`, never zero; `recordVenueCost` is append-only and needs a two-founder approval.
- `valuation.prices` answers `published: false` because the price source is the owner's decision; `OPS_VALUATION_TEST_PRICES` is TEST-only (boot refuses outside APP_ENV dev/test or with NODE_ENV=production).
- `home.config` values (`OPS_HOME_*`) stay blank until the owner sets them; a malformed value refuses boot.

## Events

Alert and restore events go to outbox tables only (`/ready` `alerts.events: outbox_only`); subjects are in `packages/events/src/catalog.ts`. Staff holds publish none.

## Ledger

No recipes and no `post`; staff holds and reversals call svc-ledger `postRecipe`, `txByKey`, `operatorReverse`; revenue reads `queryWarehouseSurface`.

## Holds, restore, alerts

- Staff holds, restore stamps, protocol listing and reversals need a second founder's approval; a crash after identity spends it makes the retry refuse `action_approval.not_founders` (no value moved; issue a fresh one). Blank owner settings: `OPS_STAFF_HOLD_CONFIRM_ACCOUNT` (confirm refuses `owner.decision`), `OPS_STAFF_HOLD_EXPIRY_MAX_HOURS` (`ops.hold_expiry_unset`), `OPS_RESTORE_TARGET` (`ops.restore_target_unset`).
- A movement in doubt is never re-sent; a `ledger.post_lost` key is re-read every 10 minutes for a day. A refused expiry release is not retried; a founder release is the way out. The ledger's custody switch refuses customer reversals at launch (`ledger.custody_layer_off`). Rollback `0011_protocol_listing.down.sql` refuses while a listing decision exists. While a movement is `settling` or `pending_retry` the hold takes no other action (`ops.hold_state_illegal`), so a release and a confirm never both post.
- Joint restore compares bank, pay and identity live row counts only while svc-ledger's posting freeze is on (`LEDGER_URL` `/health` `postingEnabled`).
- Alerts: blank `OPS_RECON_ALERT_REPEAT_SECONDS` means no re-send (`repeat_unset`); blank `OPS_ALERT_HEARTBEAT_MAX_AGE_SECONDS` leaves `overdue` null (`ops.heartbeat_window_unset`) and nothing raises an external alert yet. A check with no data or an error is `alerting`. Not built: notification groups, delivery, silences (OPS-alerts-02) and reconciliation events (OPS-reconciliation-04).

## Capital monitor and outreach CRM

- Failed venue reads read "unknown", never 0; `places` (OWNER 288) shows each own-funds place beside its outside figure, and an unreachable place or other-asset figure says so, never zero. Only TEST venues exist (`OPS_TEST_VENUE` `off`|`test`|`down`, dev/test only); blank `OPS_TEST_VENUE_BUILDER_ACCOUNT` refuses boot (`ops.capital.builder_account_unset`).
- Continuation capability is 256 bits, never in a URL, logs or an email lookup; email equality gives no authority and only finds merge candidates. Private CRM re-checks live founder authority at identity on every request. `outreach.owners` is the configured pair, Nitro then Phantom. Public limit 30 requests per IP per minute; `OPS_OUTREACH_CONFIG` with blank `OPS_TRUSTED_PROXY_CIDRS` refuses boot (`ops.crm.trusted_proxy_unconfigured`).
- Acknowledgement email confirms contact details only; notify owns the one provider attempt and uncertain acceptance stays `unresolved`. Document analytics report `disabled/api_access_unavailable`, never zero views; call and follow-up records send nothing.
- Retention: six calendar months in UTC, automatic only when `OPS_OUTREACH_CONFIG.retention` is `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}`; approved backups live 30 days at most. `privacyBegin` needs the exact preview digest; after remote erasure begins there is no rollback (retry `privacyStatus`).
- Restore into a quarantine (`OPS_OUTREACH_RESTORE_QUARANTINED=1`, notify workers off), run `node services/svc-ops/dist/outreach/restore-privacy.js apply-current` with `OPS_ERASURE_ARCHIVE_MIN_GENERATION` set, reconcile every notify erasure UUID before admitting traffic; `pg_dump` dumps are unencrypted. The archive receiver (`dist/outreach/archive-receiver.js`) needs its own database (`OPS_ERASURE_ARCHIVE_DATABASE_URL`), binds 127.0.0.1 and is never restored from a prospect backup.
- Admin and svc-ops deploy together, forward-only: once `next_action_changed` rows exist an older svc-ops cannot parse them. `db:migrate` down drops CRM data; back up first.
