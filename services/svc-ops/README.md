# svc-ops

The invitation page's enquiries, Home's owner values, the published valuation prices, and the staff desks for holds, reversals, restore, reconciliation alerts, compliance cases and the console mode. Not a second money book.

Module `core-ops`, edge prefix `/api/ops`, port `4022`.

## API

- Ledger read doors: `reconciliationEvaluations`, `txByKey` (staff holds).
- `valuation.prices` answers `published: false` because the price source is the owner's decision; `OPS_VALUATION_TEST_PRICES` is TEST-only (boot refuses outside APP_ENV dev/test or with NODE_ENV=production).
- `home.config` values (`OPS_HOME_*`) stay blank until the owner sets them; a malformed value refuses boot.

## Events

Alert and restore events go to outbox tables only; subjects are in `packages/events/src/catalog.ts`. Staff holds publish none.

## Ledger

No recipes and no `post`; staff holds and reversals call svc-ledger `postRecipe`, `txByKey`, `operatorReverse`.

## Holds, restore, alerts

- Staff holds, restore stamps and reversals need a second founder's approval; a crash after identity spends it makes the retry refuse `action_approval.not_founders` (no value moved; issue a fresh one). Blank owner settings: `OPS_STAFF_HOLD_CONFIRM_ACCOUNT` (confirm refuses `owner.decision`), `OPS_STAFF_HOLD_EXPIRY_MAX_HOURS` (`ops.hold_expiry_unset`), `OPS_RESTORE_TARGET` (`ops.restore_target_unset`).
- A movement in doubt is never re-sent; a `ledger.post_lost` key is re-read every 10 minutes for a day. A refused expiry release is not retried; a founder release is the way out. The ledger's custody switch refuses customer reversals at launch (`ledger.custody_layer_off`). While a movement is `settling` or `pending_retry` the hold takes no other action (`ops.hold_state_illegal`), so a release and a confirm never both post.
- Joint restore compares bank, pay and identity live row counts only while svc-ledger's posting freeze is on (`LEDGER_URL` `/health` `postingEnabled`).
- Alerts: blank `OPS_RECON_ALERT_REPEAT_SECONDS` means no re-send (`repeat_unset`). A check with no data or an error is `alerting`.

## Outreach enquiries

- Continuation capability is 256 bits, never in a URL, logs or an email lookup. Private CRM re-checks live founder authority at identity on every request. `outreach.owners` is the configured pair, Nitro then Phantom. Public limit 30 requests per IP per minute; `OPS_OUTREACH_CONFIG` with blank `OPS_TRUSTED_PROXY_CIDRS` refuses boot (`ops.crm.trusted_proxy_unconfigured`).
- Acknowledgement email confirms contact details only; notify owns the one provider attempt and uncertain acceptance stays `unresolved`.
- Retention: six calendar months in UTC, automatic only when `OPS_OUTREACH_CONFIG.retention` is `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}`; approved backups live 30 days at most. `privacyBegin` needs the exact preview digest; after remote erasure begins there is no rollback (retry `privacyStatus`).
- Restore into a quarantine (`OPS_OUTREACH_RESTORE_QUARANTINED=1`, notify workers off), run `node services/svc-ops/dist/outreach/restore-privacy.js apply-current` with `OPS_ERASURE_ARCHIVE_MIN_GENERATION` set, reconcile every notify erasure UUID before admitting traffic; `pg_dump` dumps are unencrypted. The archive receiver (`dist/outreach/archive-receiver.js`) needs its own database (`OPS_ERASURE_ARCHIVE_DATABASE_URL`), binds 127.0.0.1 and is never restored from a prospect backup.
- Admin and svc-ops deploy together, forward-only: once `next_action_changed` rows exist an older svc-ops cannot parse them.
