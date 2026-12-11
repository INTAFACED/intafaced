# svc-notify

Event-driven notification fan-out for `ops.notifications`. Bus events become inbox rows, and inbox rows are attempted on every channel for which the user has confirmed an address. This service holds no balances and posts no ledger transactions.

## The one thing to understand

**An attempt and an outcome are two different facts, and this service never collapses them.** Every (notification, channel) pair gets a row in `notify.deliveries` with `attempted_at` (handed to a transport), `accepted_at` (a transport accepted it for delivery) and `refusal_code` (why we did not even try). So "a transport took it", "we tried and it did not work" and "we never had anywhere to send it" stay distinguishable from the record. A database CHECK ties `accepted_at` to `status = 'accepted'`.

`accepted` means a gateway answered 2xx and took custody. It does not mean the mail server took it, the handset was reachable or a human read it; this service receives no delivery receipts. svc-bank stamps a margin call `notified_at` and runs the liquidation grace clock off that stamp, so nothing downstream may read `accepted` as "the borrower knows".

## Channels

`inapp` is the inbox row and is always available. `email`, `push` and `sms` are an authenticated POST to a configured URL: `NOTIFY_<CHANNEL>_GATEWAY_URL` plus `NOTIFY_<CHANNEL>_GATEWAY_TOKEN`. What the owner has to obtain: [`docs/OWNER-ACTIONS-NOTIFY-GATEWAYS.md`](../../docs/OWNER-ACTIONS-NOTIFY-GATEWAYS.md). No provider is named anywhere in this service (§0.7); whoever answers the URL is configuration.

- A channel with no credentials is registered, not omitted: it refuses every message with `channel.not_configured`, the refusal lands on the delivery row, and `GET /ready` and `notify.channels` name the missing variables. Nothing is dropped in silence.
- URL plus token is configured, not reachable: `channel.unprobed` until a POST proves a 2xx. `available: true` is `inapp` only.
- `NOTIFY_REQUIRED_CHANNELS` lists the out-of-app channels the deployment cannot do without; one on it with its variables missing stops the boot. In `APP_ENV=staging|prod` the variable has no default and its absence stops the boot; write `none` for "in-app only, on purpose". Dev and test require nothing.
- Addresses are validated per channel before sending (mailbox with a domain, E.164, no whitespace in a device token); a bad one is `channel.target_unroutable` and no request is made.
- SMS is one `text` (`title: body href`) cut to `NOTIFY_SMS_MAX_CHARS` from the body outwards.
- Copy arrives already rendered from `@intafaced/i18n`; the keys ride along.
- Any 2xx is acceptance. 408, 425, 429 and 5xx are retried. Other 4xx are not, including 401 and 403 on purpose: a rejected credential rejects every message. Redirects are not followed, so the bearer token never reaches a host the owner did not configure.
- Retries are bounded by `NOTIFY_MAX_DELIVERY_ATTEMPTS` in the `notify.deliveries` claim and nowhere else. Adapters contain no retry loop; `src/channels/gateway-wire.test.ts` counts requests at the server to prove it.
- The request carries `idempotency-key: <notificationId>:<channel>`.

### Telegram desk alerts (read-only)

`src/telegram/` sends the launch desk's alerts to a linked chat, apart from the four channels. The bot holds no way to trade, cancel or move money; every trading command is answered "Trading is off in chat. Open INTAFACED to trade." `NOTIFY_TELEGRAM_BOT_TOKEN` (a secret) turns it on; the webhook `POST /telegram/webhook` refuses any update without the `NOTIFY_TELEGRAM_WEBHOOK_SECRET` header (32+ characters). The TEST bot (`NOTIFY_TELEGRAM_TEST_OUTBOX`) works on `APP_ENV` dev or test only.

## Addresses

svc-notify owns `notify.channel_targets`. It does not read `identity.users.email`: §2 forbids reaching into another service's tables, and a login address is not consent to be texted. Registering sends a six-digit code through the channel being registered, which proves the address and the channel in one step. Nothing is sent to an address whose `verified_at` is null, and changing an address clears its confirmation. With no credentials, registration still records the address and returns `{ status: 'refused', code: 'channel.not_configured' }`.

## API

Procedures and routes are in `src/router.ts`. What the code does not state:

- Every procedure is self-only via `principal.userId`. Reach the service through svc-edge: `GET /api/notify/trpc/<procedure>` becomes `GET /trpc/<procedure>` on svc-notify (`NOTIFY_URL`, default `http://localhost:4015`).
- `notify.deliveries` is user-facing on purpose: the person whose collateral is at risk must see that a margin call's email never went out.
- Mute: `notify.setMute` silences out-of-app `info` and `action` traffic only. Critical severity never respects mute; the delivery row says `accepted` or a real refusal, never `channel.muted`.
- Register and verify are rate-limited per `userId` and channel (default 3 registers, 10 verifies per 15 minutes) in a fixed Postgres window (`notify.target_rate_windows`), so replicas share one budget.
- Refusal codes are the wire vocabulary; `allRefusalCodes()` in `channels/channel.ts` lists them and a pin test fails if production writes another. Clients render copy from `@intafaced/i18n`.
- `router.mount.test.ts` proves authorisation in-process; `mount.reachable.test.ts` proves the mount is reachable over a real socket. Keep both.

### Status page and notices

- Nothing is typed in as operational: a component's state comes from an open incident or maintenance notice that names it, else its newest reading inside the staleness window, else `no_data`. No uptime percentage is made.
- Owner values stay blank until a founder sets them through `statusPage.configure`, and blank refuses (component cap, staleness window, uptime window, notice categories, `challengeBits`, `subscribeRatePerHour`).
- Publishing a notice spends an identity four-eyes approval; the approver cannot also publish. A resolved incident is final. A published postmortem is never edited.
- Maintenance state is derived, never held by a timer; only operators move it on, and a completed or cancelled window is final.
- A members' notice (audience `p2p-merchants`) is on no public read, is never mailed to status subscribers and cannot be re-sent to them. With `P2P_URL` unset or svc-p2p not answering, the read refuses `notify.notice_audience_unavailable` rather than guess.
- Subscriptions are double opt-in; links are HMAC-signed with `NOTIFY_STATUS_LINK_SECRET`, and opening a link changes nothing until its button is pressed. A webhook must be https to a public address, checked when saved and again at send time; redirects are not followed.
- Each fan-out send writes `notify.status_deliveries` first and takes a two-minute lease, so a second fan-out never sends again and two racing fan-outs cannot both send.
- `navMetrics.searchMiss` is public and unthrottled except by the edge limiter, so its counts are approximate.

### Guest outreach emails

`guestNotifications.send`, `get` and `eraseSubmission` are POST mutations restricted to authenticated `svc-ops` with v2 signatures over the exact body. Configure a dedicated `NOTIFY_OPS_SERVICE_SECRET` (32+ characters, distinct from `EDGE_PRINCIPAL_SECRET`); absent, guest ingress stays closed. GET is not a signed lookup.

- Guest email never looks up identity by email and never creates or verifies a platform channel target. Callers cannot supply a subject, HTML, template or link. The acknowledgement says "contact details received", never "questionnaire complete".
- The queue commits the immutable business key and claim before handing a message to the transport. One transport attempt per business request: a timeout, lost response, ambiguous failure or expired claim becomes `unresolved` with `guest.acceptance_unknown` and is never blindly resent; staff resolve it with gateway evidence. Changing recipient or content under one key refuses `guest.request_conflict`.
- Recipient budget: 3 attempts per 15-minute fixed window shared across replicas (`NOTIFY_GUEST_ADDRESS_MAX_PER_WINDOW`, `NOTIFY_GUEST_ADDRESS_WINDOW_MS`); only a recipient hash is stored.
- `eraseSubmission` purges recipient and staff text and any gateway reference, keeping the minimum business hash and outcome, and refuses `guest.delivery_in_progress` while a live claim exists. Ops owns submission and contact erasure.
- Service keys: with `S2S_AUTH_MODE`, `S2S_KEYRING` and the signing pair set, `dual` accepts the key and the pairwise secret, `keypair` the key only. A key-signed call that fails is refused and never retried against the secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.

## Events

Publishes: none. Consumes (each is a durable; `src/event-wiring-matrix.ts` holds the effect of each and must match `src/events.ts`):

| Subject                                            | Consumer (durable)                       |
| -------------------------------------------------- | ---------------------------------------- |
| `intafaced.trade.fill.settled`                     | `notify-fill-settled`                    |
| `intafaced.trade.order.updated`                    | `notify-order-updated`                   |
| `intafaced.trade.position.updated`                 | `notify-position-updated`                |
| `intafaced.p2p.escrow.locked`                      | `notify-p2p-escrow-locked`               |
| `intafaced.p2p.escrow.released`                    | `notify-p2p-escrow-released`             |
| `intafaced.p2p.escrow.refunded`                    | `notify-p2p-escrow-refunded`             |
| `intafaced.p2p.trade.disputed`                     | `notify-p2p-trade-disputed`              |
| `intafaced.p2p.trade_fiat.sent`                    | `notify-p2p-trade-fiat-sent`             |
| `intafaced.p2p.offer.paused`                       | `notify-p2p-offer-paused`                |
| `intafaced.academy.discussion_post.deleted`        | `notify-academy-discussion-post-deleted` |
| `intafaced.p2p.trader.posted`                      | `notify-p2p-trader-posted`               |
| `intafaced.p2p.remark_case.opened`                 | `notify-p2p-remark-case-opened`          |
| `intafaced.identity.kyc.approved`                  | `notify-kyc-approved`                    |
| `intafaced.identity.security_factor.updated`       | `notify-security-factor-changed`         |
| `intafaced.identity.rank.updated`                  | `notify-rank-updated`                    |
| `intafaced.token.stake.created`                    | `notify-stake-created`                   |
| `intafaced.bank.margin_call.created`               | `notify-bank-margin-called`              |
| `intafaced.bank.personal_request.created`          | `notify-personal-request-created`        |
| `intafaced.bank.personal_request.settled`          | `notify-personal-request-settled`        |
| `intafaced.bank.personal_transfer.posted`          | `notify-personal-transfer-posted`        |
| `intafaced.pay.deposit_credit.posted`              | `notify-pay-deposit-credit-posted`       |
| `intafaced.trade.copy.skipped`                     | `notify-copy-skipped`                    |
| `intafaced.trade.copy.stopped`                     | `notify-copy-stopped`                    |
| `intafaced.trade.recurring_buy.paused`             | `notify-recurring-buy-suspended`         |
| `intafaced.agents.usage_alert.crossed`             | `notify-agent-usage-alert`               |
| `intafaced.agents.alert.triggered`                 | `notify-agent-alert-fired`               |
| `intafaced.agents.approval.requested`              | `notify-agent-approval-requested`        |
| `intafaced.agents.run.completed`                   | `notify-agent-run-completed`             |
| `intafaced.bank.scheduled_reminder.triggered`      | `notify-bank-scheduled-reminder`         |
| `intafaced.bank.scheduled_run.failed`              | `notify-bank-scheduled-failed`           |
| `intafaced.support.ticket.resolved`                | `notify-support-ticket-resolved`         |
| `intafaced.quant.order.filled`                     | `notify-quant-order-filled`              |
| `intafaced.agents.action.rejected`                 | `notify-agent-action-rejected`           |
| `intafaced.agents.action.completed`                | `notify-agent-action-completed`          |
| `intafaced.ledger.freeze.updated`                  | `notify-ledger-freeze-updated`           |
| `intafaced.trade.venue_delisting.created`          | `notify-venue-delisting`                 |
| `intafaced.trade.venue_risk_alert.crossed`         | `notify-venue-risk-alert`                |
| `intafaced.trade.venue_margin_use.crossed`         | `notify-venue-margin-use`                |
| `intafaced.trade.venue_profit_lock.crossed`        | `notify-venue-profit-lock`               |
| `intafaced.core-ops.reconciliation_alert.opened`   | `notify-recon-alert-opened`              |
| `intafaced.core-ops.reconciliation_alert.updated`  | `notify-recon-alert-updated`             |
| `intafaced.core-ops.reconciliation_alert.resolved` | `notify-recon-alert-resolved`            |
| `intafaced.core-ops.reconciliation_alert.accepted` | `notify-recon-alert-accepted`            |

- Only margin calls and liquidations are **critical** (inbox row plus fan-out). A critical notification records a refusal on every out-of-app channel even when the user registered none, and a mute does not silence it.
- `bank.margin_call.created` is keyed `<loanId>:<sequence>`: a loan can be called, cured and called again, and the second call is a different fact.
- `trade.order.updated` writes only on cancelled, rejected and expired; `trade.position.updated` only on `liquidated`. Widening either is product law, held in `DEFAULT_ORDER_TERMINAL_NOTIFY_POLICY` and `DEFAULT_POSITION_NOTIFY_POLICY` (`src/events.ts`), never an environment variable. Keys are `<orderId>:<status>` and `<positionId>:<status>`; `ts` is deliberately not part of them.
- `ledger.freeze.updated` writes one `notify.system_notices` row (audience `all`), merged into every inbox read; it reports the svc-ledger posting freeze only. A missing copy key throws and the event is redelivered. Venue delisting notices work the same way.
- Reconciliation alert transitions go to `notify.reconciliation_alert_feed` only: nothing is sent out of app and nothing reaches a customer's inbox.
- A consumer whose stream does not exist yet is reported pending on `GET /ready` rather than failing the boot; JetStream retains 90 days and the consumer replays on a later boot.

### Idempotency and backpressure

- Inserts dedupe on `(user_id, source_subject, source_idempotency_key)`; each send claims `(notification_id, channel)` atomically. A redelivery still runs fan-out, which recovers a send lost between insert and transport.
- A handler naks only when a channel wants another attempt. A permanently broken address does not nak, or it would burn the redelivery budget for channels that worked.
- After `NOTIFY_MAX_DELIVERY_ATTEMPTS` the row is `abandoned`. A one-minute sweep (`reapExhausted`) retires rows JetStream parked, and stuck-`pending` rows whose lease has been dead longer than `STUCK_PENDING_GRACE_MS`. `channel.attempts_exhausted` names the first case and `channel.delivery_stuck` the second.
- Recipient quarantine: when `NOTIFY_QUARANTINE_FAILURE_THRESHOLD` abandoned sends accumulate, non-critical sends to that address are refused `channel.recipient_quarantined`; critical ones are still attempted. A provider outage can quarantine many recipients; `notify.operatorReleaseRecipient` and the threshold are the lever.
- Out-of-app bodies append `notify.channel.footer`; verification messages do not.

### Channel settings and identity message templates

Both are owner configuration that changes what leaves the platform, so each change is appended behind a two-person approval (the same identity approval the notice board uses; a missing approval consumer refuses `notify.approval_unavailable`, the same person refuses `notify.approval_same_operator`, a spent id `notify.approval_spent`, and so does an approval made for a different action). `channelSettingProposal`, `templateProposal` and `contactPolicyProposal` return the `actionType` (`notify.config`), hash, target and version the second person's approval has to carry.

- `notify.setChannelSettings` can switch a channel off or on, but cannot make an unconfigured channel send. Switched-off channels refuse `channel.disabled`.
- A sender resolves a message template once at enqueue, so a later edit never changes a message in flight. Nothing is seeded: a key with no version resolves to `notify.template_unset`. Test-send goes only to the caller's own confirmed address.

### Notification targets and `notify.inboxPolicy`

Every `href` an emitter writes is an internal path the customer app can open; `event-href-targets.test.ts` pins the list, so a new emitter with an unknown target fails. Stored rows are not rewritten. `notify.inboxPolicy` serves the owner values for page size, unread cap and retention; blank comes back `null` with its typed code.

## Price alerts (v22.alerts MVP)

Evaluation rides the same fan-out as every other notification; there is no second delivery path.

- Evaluation is a mounted sweep (`AlertService.evaluateDueAlerts`, driven from `index.ts` every `ALERT_SWEEP_INTERVAL_MS`); the last pass is on `/ready`, and a null `lastAt` means the driver never ran. A watch nothing evaluates is the failure to avoid.
- Dark mark refuse: a `dark` mark source cannot fire, an absent quote is refused rather than read as zero, and a mark older than 300s or more than 30s in the future is not accepted. When the mark is unavailable the outcome is `alert.price_unavailable` and nothing is written to the inbox.
- `MarkSource.kind` (`dark` | `live`) is required, because an optional field with a default is how a dark source silently reads as a live one. `live` is claimed only by `createTradeHttpMarkSource`, wired when `TRADE_URL` is set.
- Reads and creates return `evaluation: { markSource, canFire, code }`, so a client cannot show a watchlist without the fact that nothing on it can cross. `canFire: true` says the wiring is not missing and nothing more: delivery is best-effort (§8), with no SLA.
- Notify first, then mark the watch `fired`, only once create produced or recovered a row; the inverse burned watches under a fan-out kill or crash. The key is `<alertId>:<markPrice>`.
- If `NOTIFY_REQUIRED_CHANNELS` names a channel that cannot deliver, a crossing watch refuses by name rather than silently dropping the device leg.
- Owner-set limits (`NOTIFY_ALERT_MAX_EXPIRY_DAYS`, `NOTIFY_ALERT_TEXT_MAX_LENGTH`, `NOTIFY_ALERT_MAX_CONDITIONS`, `NOTIFY_ALERT_MAX_ACTIVE_PRICE`, `NOTIFY_ALERT_BURST_WINDOW_MINUTES`, `NOTIFY_ALERT_BURST_MAX_TRIGGERS`) have no default: blank refuses with a typed code, or leaves burst auto-stop off.
- A `side` alert (`bid`, `ask`, `last`) never falls back to another side; a ticker without it refuses `notify.price_source_unavailable`.
- Trigger frequencies other than once and technical (indicator) alerts are not built and are refused, not faked.

## Ledger

This service holds no balances and posts no ledger transactions.

## Kill-switches

| Switch                      | Effect                                                                       |
| --------------------------- | ---------------------------------------------------------------------------- |
| `NOTIFY_FANOUT_ENABLED`     | Off: consumers ack, nothing is written, nothing is sent anywhere.            |
| `NOTIFY_OUT_OF_APP_ENABLED` | Off: inbox still fills; every out-of-app channel refuses `channel.disabled`. |
| `NOTIFY_INCIDENT_SILENCE`   | On: `venueIncident.allFine` stays false until `NOTIFY_INCIDENT_ALL_CLEAR`.   |
| flag `notify.fanout`        | Module kill-switch in `packages/config`.                                     |

`NOTIFY_OUT_OF_APP_ENABLED=false` is the one to reach for in an incident: it silences customers' phones without blinding them. Neither it nor `NOTIFY_FANOUT_ENABLED=false` may be combined with a non-empty `NOTIFY_REQUIRED_CHANNELS`: requiring a channel while switching sending off is the shape a bad rollback takes, and the env schema refuses the boot. `none` may turn them off. Turning sending back on is not an all-clear unless `NOTIFY_INCIDENT_ALL_CLEAR` is set and matching `GET /markets` is open.

## Environment

Variables are in `src/env.ts`. An empty string is treated as absent, because `docker compose` interpolates an unset variable to one; otherwise an unwired gateway would fail `z.string().url()` and take the service down instead of leaving the channel unconfigured. Traps and owner-set values with no default:

| Variable                                            | Notes                                                                                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `NOTIFY_{EMAIL,PUSH,SMS}_GATEWAY_TOKEN`             | 16+ chars. A URL without a token refuses to boot: it is an open relay.                                                                 |
| `NOTIFY_GATEWAY_TIMEOUT_MS`                         | Default 5000, max 25000 (claim-lease ceiling) so a lease always outlasts one attempt.                                                  |
| `NOTIFY_MAX_DELIVERY_ATTEMPTS`                      | 1-5, at or below the bus `maxDeliver`. Blank refuses `notify.max_delivery_attempts_unset`: never invent 3. Owner may set 3 explicitly. |
| `NOTIFY_VERIFY_TTL_MINUTES`                         | 1-120. Blank refuses `notify.verify_ttl_unset`: never invent 15. Owner may set 15 explicitly.                                          |
| `NOTIFY_VERIFY_CODE_PEPPER`                         | Required. Blank refuses `notify.verify_code_pepper_unset` - no default. HMAC key for confirmation codes.                               |
| `NOTIFY_INBOX_PAGE_SIZE`, `NOTIFY_INBOX_UNREAD_CAP` | Blank reports a typed code: never invent 20 or 99.                                                                                     |
| `MATCHING_URL`                                      | Unset: venue halt unwired (not allFine, not an invented halt). Never POST /halt-all.                                                   |
| `NOTIFY_STATUS_MAIL_TRANSPORT`                      | `local-outbox` only with `APP_ENV` dev or test; else boot refuses.                                                                     |

## Independent mailbox relay

`node services/svc-notify/dist/gateway/index.js` starts a private relay independent of the platform bus, identity, guest database and notification workers. It adapts the email gateway envelope to a configured HTTPS mailbox endpoint accepting `{to:[address], displayName, subject, text}` and an empty HTTP 204. A 204 confirms endpoint acceptance, not recipient arrival or reading.

Provision a separate notify-owned receipt database or schema and role first. Set `NOTIFY_RELAY_DATABASE_URL`, `NOTIFY_RELAY_TOKEN` (32-4096 printable characters), `NOTIFY_RELAY_SEND_URL` (the full HTTPS send endpoint), `NOTIFY_RELAY_SEND_TOKEN` (a distinct private upstream credential), `NOTIFY_RELAY_TIMEOUT_MS` (100-10000) and `NOTIFY_RELAY_PORT`. `NOTIFY_RELAY_HOST` defaults to `127.0.0.1`; keep the listener private behind verified TLS ingress. Point the main service's email gateway URL at that ingress `/send` and its token at the relay bearer; its transport budget must outlast the bounded relay attempt. `/ready` is authenticated, checks receipt storage only and returns upstream `unprobed`.

- The entrypoint applies only `drizzle/gateway/0000_mailbox_relay.sql`; normal guest migrations never enumerate that subdirectory. Never include this database in a prospect or guest rollback, and it must survive any guest restoration. An identical guest and relay database URL refuses startup, but URL spelling cannot prove physical independence, restricted access or backup protection: verify host and restore placement before live traffic.
- Guest transport keys derive from the immutable business key. The relay commits a hashed key and delivery fingerprint before one upstream attempt and retains no recipient, body, notification ID, credential or response body. Concurrent, crashed or unknown attempts never authorize another send; exact accepted repeats return the original receipt, changed delivery under that key conflicts. Upstream 401, 403 and 422 are permanent; other statuses, timeouts and failed or late receipt writes stay acceptance-unknown. Keep those distinctions in the CRM.
- The checks do not establish deployed TLS, upstream credential validity, recipient arrival, backup rotation or human mailbox monitoring.
