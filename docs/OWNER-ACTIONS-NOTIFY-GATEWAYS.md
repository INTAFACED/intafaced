# Owner actions — turning on email, push and SMS

> **Not current rules (2026-10-17).** AGENTS.md and the code win.

For Nitro. Until the owner supplies a gateway, email, push and SMS refuse with `channel.not_configured`; users get notifications in the app only. The gateway token must be at least 16 characters: a shorter one on a message-sending endpoint is an open relay.

Owner decisions (§8; an agent must not choose them): which provider, in which jurisdictions, under what contract; whether SMS is a required channel; any user-facing statement that a message was delivered. The strongest claim the service makes is `accepted_at`, never delivered: svc-bank starts the liquidation grace clock from a margin call's `notified_at`. Staging and production refuse to boot without `NOTIFY_REQUIRED_CHANNELS` (`none` for in-app only).
