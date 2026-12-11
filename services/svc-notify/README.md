# svc-notify

Event-driven notification fan-out for `ops.notifications`: bus events become inbox rows, attempted on every channel for which the user has a confirmed address; it holds no balances and posts no ledger transactions.

An attempt and an outcome are different facts and are never collapsed: each (notification, channel) row in `notify.deliveries` has `attempted_at`, `accepted_at` (a CHECK ties it to `status = 'accepted'`) and `refusal_code`. `accepted` means a gateway answered 2xx, not that the mail server, handset or human got it; there are no delivery receipts. svc-bank runs the liquidation grace clock off a margin call's `notified_at`, so nothing downstream may read `accepted` as "the borrower knows".

## Channels

- `inapp` is always available. `email`, `push`, `sms` are an authenticated POST to `NOTIFY_<CHANNEL>_GATEWAY_URL` with `NOTIFY_<CHANNEL>_GATEWAY_TOKEN` (owner's part: [`docs/OWNER-ACTIONS-NOTIFY-GATEWAYS.md`](../../docs/OWNER-ACTIONS-NOTIFY-GATEWAYS.md)). No provider is named anywhere (§0.7). The request carries `idempotency-key: <notificationId>:<channel>`.
- A channel with no credentials is registered, not omitted: it refuses with `channel.not_configured` on the delivery row. URL plus token is `channel.unprobed` until a POST proves a 2xx. Nothing is dropped in silence.
- `NOTIFY_REQUIRED_CHANNELS`: a listed channel with variables missing stops boot. In `APP_ENV=staging|prod` it has no default and its absence stops boot; `none` means in-app only, on purpose.
- Any 2xx is acceptance; 408, 425, 429 and 5xx retry; other 4xx do not, 401 and 403 on purpose (a rejected credential rejects every message). Redirects are not followed, so the bearer token never reaches an unconfigured host.
- Retries are bounded by `NOTIFY_MAX_DELIVERY_ATTEMPTS` in the `notify.deliveries` claim only; adapters have no retry loop (`src/channels/gateway-wire.test.ts` counts requests).
- Telegram (`src/telegram/`) is read-only desk alerts: no trading, cancelling or money movement. `NOTIFY_TELEGRAM_BOT_TOKEN` enables it; `POST /telegram/webhook` refuses any update without the `NOTIFY_TELEGRAM_WEBHOOK_SECRET` header (32+ characters). The TEST bot (`NOTIFY_TELEGRAM_TEST_OUTBOX`) is dev/test only.
- svc-notify owns `notify.channel_targets` and never reads `identity.users.email` (§2; a login address is not consent to be texted). Registering sends a six-digit code through the channel being registered; nothing is sent to an address with null `verified_at`, and changing an address clears it.

## API

Routes are in `src/router.ts`. Every procedure is self-only via `principal.userId`. Through svc-edge, `GET /api/notify/trpc/<procedure>` becomes `GET /trpc/<procedure>` (`NOTIFY_URL`, default `http://localhost:4015`).

- `notify.deliveries` is user-facing on purpose: a borrower must see that a margin call's email never went out.
- `notify.setMute` silences out-of-app `info` and `action` only; critical never respects mute, and its row says `accepted` or a real refusal, never `channel.muted`.
- Register and verify are rate-limited per `userId` and channel (default 3 and 10 per 15 minutes) in `notify.target_rate_windows`, so replicas share one budget.
- Refusal codes are the wire vocabulary: `allRefusalCodes()` in `channels/channel.ts`; a pin test fails if production writes another.
- Status page: a component's state comes from an open incident or maintenance notice naming it, else its newest reading inside the staleness window, else `no_data`; no uptime percentage is made. Owner values (component cap, staleness window, uptime window, notice categories, `challengeBits`, `subscribeRatePerHour`) stay blank until a founder sets them via `statusPage.configure`, and blank refuses.
- Publishing a notice spends an identity four-eyes approval and the approver cannot also publish; a resolved incident is final, a published postmortem is never edited, maintenance state is derived and a completed or cancelled window is final.
- A members' notice (audience `p2p-merchants`) is on no public read and is never mailed to status subscribers; with `P2P_URL` unset or svc-p2p silent the read refuses `notify.notice_audience_unavailable`.
- Subscriptions are double opt-in with links HMAC-signed by `NOTIFY_STATUS_LINK_SECRET`; opening a link changes nothing until its button is pressed. Webhooks must be https to a public address, checked at save and at send; each fan-out send writes `notify.status_deliveries` first under a two-minute lease. `navMetrics.searchMiss` is public, so its counts are approximate.
- `guestNotifications.send`, `get` and `eraseSubmission` are POST mutations for authenticated `svc-ops` only, v2 signatures over the exact body, with a dedicated `NOTIFY_OPS_SERVICE_SECRET` (32+ characters, distinct from `EDGE_PRINCIPAL_SECRET`); absent, guest ingress stays closed. Guest email never looks up identity by email, never creates a channel target, and callers cannot supply subject, HTML, template or link.
- Guest queue: one transport attempt per business request; a timeout, lost response, ambiguous failure or expired claim becomes `unresolved` (`guest.acceptance_unknown`) and is never blindly resent; changing recipient or content under one key refuses `guest.request_conflict`. Budget 3 attempts per 15 minutes per recipient (`NOTIFY_GUEST_ADDRESS_MAX_PER_WINDOW`, `NOTIFY_GUEST_ADDRESS_WINDOW_MS`). `eraseSubmission` refuses `guest.delivery_in_progress` while a claim is live; ops owns submission and contact erasure.
- Price alerts ride the same fan-out. `MarkSource.kind` (`dark` | `live`) is required so a dark source never reads as live; a dark, absent, over-300s-old or future-dated mark yields `alert.price_unavailable` and writes nothing. Notify first, then mark the watch `fired`; key `<alertId>:<markPrice>`. `canFire: true` is not an SLA (§8). A `side` alert never falls back to another side. Other frequencies and technical alerts are refused, not faked. Owner-set limits (`NOTIFY_ALERT_MAX_EXPIRY_DAYS`, `NOTIFY_ALERT_TEXT_MAX_LENGTH`, `NOTIFY_ALERT_MAX_CONDITIONS`, `NOTIFY_ALERT_MAX_ACTIVE_PRICE`, `NOTIFY_ALERT_BURST_WINDOW_MINUTES`, `NOTIFY_ALERT_BURST_MAX_TRIGGERS`) have no default: blank refuses with a typed code, or leaves burst auto-stop off.

### Channel settings and identity message templates

Owner configuration that changes what leaves the platform is appended behind a two-person approval: a missing approval consumer refuses `notify.approval_unavailable`, the same person `notify.approval_same_operator`, a spent id `notify.approval_spent`, and so does an approval made for a different action. `channelSettingProposal`, `templateProposal` and `contactPolicyProposal` return the `actionType` (`notify.config`), hash, target and version the approval must carry. A template resolves once at enqueue and nothing is seeded (`notify.template_unset`). `notify.inboxPolicy` owner values (page size, unread cap, retention) come back `null` when blank.

## Events

Publishes none. Each consumed subject is a durable; `src/event-wiring-matrix.ts` must match `src/events.ts`.

- trade: `intafaced.trade.fill.settled` (`notify-fill-settled`), `intafaced.trade.order.updated` (`notify-order-updated`), `intafaced.trade.position.updated` (`notify-position-updated`), `intafaced.trade.copy.skipped` (`notify-copy-skipped`), `intafaced.trade.copy.stopped` (`notify-copy-stopped`), `intafaced.trade.recurring_buy.paused` (`notify-recurring-buy-suspended`), `intafaced.trade.venue_delisting.created` (`notify-venue-delisting`), `intafaced.trade.venue_risk_alert.crossed` (`notify-venue-risk-alert`), `intafaced.trade.venue_margin_use.crossed` (`notify-venue-margin-use`), `intafaced.trade.venue_profit_lock.crossed` (`notify-venue-profit-lock`)
- p2p: `intafaced.p2p.escrow.locked` (`notify-p2p-escrow-locked`), `intafaced.p2p.escrow.released` (`notify-p2p-escrow-released`), `intafaced.p2p.escrow.refunded` (`notify-p2p-escrow-refunded`), `intafaced.p2p.trade.disputed` (`notify-p2p-trade-disputed`), `intafaced.p2p.trade_fiat.sent` (`notify-p2p-trade-fiat-sent`), `intafaced.p2p.offer.paused` (`notify-p2p-offer-paused`), `intafaced.p2p.trader.posted` (`notify-p2p-trader-posted`), `intafaced.p2p.remark_case.opened` (`notify-p2p-remark-case-opened`)
- academy: `intafaced.academy.discussion_post.deleted` (`notify-academy-discussion-post-deleted`)
- identity: `intafaced.identity.kyc.approved` (`notify-kyc-approved`), `intafaced.identity.security_factor.updated` (`notify-security-factor-changed`), `intafaced.identity.rank.updated` (`notify-rank-updated`)
- token: `intafaced.token.stake.created` (`notify-stake-created`)
- bank: `intafaced.bank.margin_call.created` (`notify-bank-margin-called`), `intafaced.bank.personal_request.created` (`notify-personal-request-created`), `intafaced.bank.personal_request.settled` (`notify-personal-request-settled`), `intafaced.bank.personal_transfer.posted` (`notify-personal-transfer-posted`), `intafaced.bank.scheduled_reminder.triggered` (`notify-bank-scheduled-reminder`), `intafaced.bank.scheduled_run.failed` (`notify-bank-scheduled-failed`)
- pay: `intafaced.pay.deposit_credit.posted` (`notify-pay-deposit-credit-posted`)
- agents: `intafaced.agents.usage_alert.crossed` (`notify-agent-usage-alert`), `intafaced.agents.alert.triggered` (`notify-agent-alert-fired`), `intafaced.agents.approval.requested` (`notify-agent-approval-requested`), `intafaced.agents.run.completed` (`notify-agent-run-completed`), `intafaced.agents.action.rejected` (`notify-agent-action-rejected`), `intafaced.agents.action.completed` (`notify-agent-action-completed`)
- support: `intafaced.support.ticket.resolved` (`notify-support-ticket-resolved`)
- quant: `intafaced.quant.order.filled` (`notify-quant-order-filled`)
- ledger: `intafaced.ledger.freeze.updated` (`notify-ledger-freeze-updated`)
- core-ops: `intafaced.core-ops.reconciliation_alert.opened` (`notify-recon-alert-opened`), `intafaced.core-ops.reconciliation_alert.updated` (`notify-recon-alert-updated`), `intafaced.core-ops.reconciliation_alert.resolved` (`notify-recon-alert-resolved`), `intafaced.core-ops.reconciliation_alert.accepted` (`notify-recon-alert-accepted`)

- Only margin calls and liquidations are critical: a refusal is recorded on every out-of-app channel even if the user registered none, and mute does not silence them. `bank.margin_call.created` is keyed `<loanId>:<sequence>` (a cured loan can be called again).
- `trade.order.updated` writes only on cancelled, rejected, expired and `trade.position.updated` only on `liquidated`; widening is product law in `DEFAULT_ORDER_TERMINAL_NOTIFY_POLICY` and `DEFAULT_POSITION_NOTIFY_POLICY` (`src/events.ts`), never env. Keys are `<orderId>:<status>` and `<positionId>:<status>`, without `ts`.
- `ledger.freeze.updated` and venue delistings write one `notify.system_notices` row (audience `all`); reconciliation alert transitions go to `notify.reconciliation_alert_feed` only, never out of app or to a customer inbox.
- Inserts dedupe on `(user_id, source_subject, source_idempotency_key)`; a redelivery still runs fan-out. A handler naks only when a channel wants another attempt, never for a permanently broken address. After `NOTIFY_MAX_DELIVERY_ATTEMPTS` the row is `abandoned` (`channel.attempts_exhausted`, or `channel.delivery_stuck` for stuck `pending` past `STUCK_PENDING_GRACE_MS`).
- When `NOTIFY_QUARANTINE_FAILURE_THRESHOLD` sends to an address are abandoned, non-critical sends are refused `channel.recipient_quarantined` and critical ones still attempted; `notify.operatorReleaseRecipient` is the lever.

## Ledger

This service holds no balances and posts no ledger transactions.

## Operation

- `NOTIFY_FANOUT_ENABLED` off: consumers ack, nothing is written or sent. `NOTIFY_OUT_OF_APP_ENABLED` off: inbox still fills, out-of-app refuses `channel.disabled`; use it in an incident. Neither may combine with a non-empty `NOTIFY_REQUIRED_CHANNELS` (boot refuses). `NOTIFY_INCIDENT_SILENCE` on keeps `venueIncident.allFine` false until `NOTIFY_INCIDENT_ALL_CLEAR`; turning sending back on is not an all-clear. `MATCHING_URL` unset: venue halt unwired; never POST /halt-all.
- Env is in `src/env.ts`; an empty string is absent (docker compose interpolates unset to one). Owner-set, no default, never invented: `NOTIFY_MAX_DELIVERY_ATTEMPTS` (1-5; blank refuses `notify.max_delivery_attempts_unset`, never 3), `NOTIFY_VERIFY_TTL_MINUTES` (1-120; blank refuses `notify.verify_ttl_unset`, never 15), `NOTIFY_INBOX_PAGE_SIZE`, `NOTIFY_INBOX_UNREAD_CAP`.
- `NOTIFY_VERIFY_CODE_PEPPER`: Required. Blank refuses `notify.verify_code_pepper_unset` - no default.
- A gateway URL without a 16+ character token refuses to boot (open relay). `NOTIFY_GATEWAY_TIMEOUT_MS` max 25000, the claim-lease ceiling. `NOTIFY_STATUS_MAIL_TRANSPORT=local-outbox` only in dev or test.
- Mailbox relay (`node services/svc-notify/dist/gateway/index.js`) needs its own notify-owned receipt database (`NOTIFY_RELAY_DATABASE_URL`, never in a guest rollback or restore; applies only `drizzle/gateway/0000_mailbox_relay.sql`) plus `NOTIFY_RELAY_TOKEN`, `NOTIFY_RELAY_SEND_URL`, `NOTIFY_RELAY_SEND_TOKEN`, `NOTIFY_RELAY_TIMEOUT_MS`, `NOTIFY_RELAY_PORT`; keep it private behind TLS ingress. Its 204 means endpoint acceptance only; upstream 401, 403, 422 are permanent, other failures stay acceptance-unknown, and it commits the hashed key before one upstream attempt.
