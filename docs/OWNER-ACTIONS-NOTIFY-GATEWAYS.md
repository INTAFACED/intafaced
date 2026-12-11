# Owner actions — turning on email, push and SMS

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

For Nitro. Until the owner supplies a gateway, email, push and SMS refuse with `channel.not_configured` on the delivery row; users get every notification in the app only. A margin call that reaches only the in-app inbox reaches a user who may not be looking.

Per channel the owner supplies one URL and one token (`NOTIFY_EMAIL_GATEWAY_*`, `NOTIFY_PUSH_GATEWAY_*`, `NOTIFY_SMS_GATEWAY_*`; shapes in `.env.example`, already passed through by `docker-compose.apps.yml`). No provider is named in code. The token must be at least 16 characters: a shorter one on a message-sending endpoint is an open relay.

Set `NOTIFY_REQUIRED_CHANNELS` (for example `email,sms`) to the channels the deployment depends on: a listed channel without both variables stops the service at boot. Write `none` for in-app only. Staging and production refuse to boot without the line; dev and test leave it out.

The gateway is one HTTP endpoint taking `POST` with `authorization: Bearer <token>` and `idempotency-key: <notification id>:<channel>`, answering any 2xx when it accepted the message. Fields per channel: [`services/svc-notify/README.md`](../services/svc-notify/README.md). Either buy a provider with an HTTP send API or run a small forwarder.

Owner decisions (§8; an agent must not choose them): which provider, in which jurisdictions, under what contract; whether SMS is a required channel; any user-facing statement that a message was delivered.

The strongest claim the service makes is `accepted_at` (a transport accepted it), never delivered: no channel returns receipts. svc-bank starts the liquidation grace clock from a margin call's `notified_at`, so that word must not mean more than it does.

Check: `GET /ready` on svc-notify lists each channel's `available` and `required` and the variables still missing. Registering an address in the app sends a six-digit code through that channel; an unwired gateway gives `refused` with the reason.
