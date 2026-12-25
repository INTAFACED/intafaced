# svc-ops

The invitation page's enquiries and the staff desks for reversals, restore, reconciliation alerts and the console mode. Not a second money book.

Module `core-ops`, edge prefix `/api/ops`, port `4022`.

## API

- Ledger read door: `reconciliationEvaluations`.
- Retired slices (`home.config`, `valuation.prices`, `outreach.publicSettings`/`setPublicSettings`, `compliance.*` cases and inboxes, and CRM reporting doors `outreach.metrics`, `outreach.upsertCampaign`, `outreach.upsertSourceMapping`) left the code until their turn and wait in git at the tag `before-purge-2026-12-25` (project-state decision PR #5314).

## Events

Alert and restore events go to outbox tables only; subjects are in `packages/events/src/catalog.ts`.

## Ledger

No recipes and no `post`; reversals call svc-ledger `operatorReverse`. Holding a customer's balance left the code (project-state decision PR #5488); the rows of old holds stay.

## Reversals, restore, alerts

- Restore stamps and reversals need a second founder's approval; a crash after identity spends it makes the retry refuse `action_approval.not_founders` (no value moved; issue a fresh one). Blank owner setting: `OPS_RESTORE_TARGET` (`ops.restore_target_unset`).
- The ledger refuses a reversal that would touch a customer's balance (`ledger.custody_layer_off`).
- Joint restore compares ledger, bank and identity live row counts only while svc-ledger's posting freeze is on (`LEDGER_URL` `/health` `postingEnabled`). (`svc-pay` was retired under `project-state#5641`, `project-state decision PR #5314` / `#5610`, tag `before-purge-2026-12-25`.)
- Alerts: blank `OPS_RECON_ALERT_REPEAT_SECONDS` means no re-send (`repeat_unset`). A check with no data or an error is `alerting`.

## Outreach enquiries

- Continuation capability is 256 bits, never in a URL, logs or an email lookup. Private CRM re-checks live founder authority at identity on every request. `outreach.owners` is the configured pair, Nitro then Phantom. Public limit 30 requests per IP per minute; `OPS_OUTREACH_CONFIG` with blank `OPS_TRUSTED_PROXY_CIDRS` refuses boot (`ops.crm.trusted_proxy_unconfigured`).
- Acknowledgement email confirms contact details only; notify owns the one provider attempt and uncertain acceptance stays `unresolved`.
- Retention: six calendar months in UTC, automatic only when `OPS_OUTREACH_CONFIG.retention` is `{"publishedPolicy":"six_calendar_months_v1","automationEnabled":true}`; approved backups live 30 days at most. `privacyBegin` needs the exact preview digest; after remote erasure begins there is no rollback (retry `privacyStatus`).
- Restore into a quarantine (`OPS_OUTREACH_RESTORE_QUARANTINED=1`, notify workers off), run `node services/svc-ops/dist/outreach/restore-privacy.js apply-current` with `OPS_ERASURE_ARCHIVE_MIN_GENERATION` set, reconcile every notify erasure UUID before admitting traffic; `pg_dump` dumps are unencrypted. The archive receiver (`dist/outreach/archive-receiver.js`) needs its own database (`OPS_ERASURE_ARCHIVE_DATABASE_URL`), binds 127.0.0.1 and is never restored from a prospect backup.
- Admin and svc-ops deploy together, forward-only: once `next_action_changed` rows exist an older svc-ops cannot parse them.
