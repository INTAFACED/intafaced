# ADR: No other website may frame our ramp

Rule `RAMP-NO-FRAMING` (agents, under Nitro's 2026-10-14 delegation): no third-party site may frame any ramp, checkout or bank page; hosted top-level only (passkeys and money-out step-up fail in cross-origin frames and webviews). `GET /api/widget/ramp` answers 410. The retired route logs the Referer origin only, never a path or query.

Partner session link and `ramp_partners` registry are designed, not built. When built:

- Session token never in a query string; use the URL fragment, redeem by POST body, redeem only after first-party sign-in, binding `user_id` and checking expiry in the same `UPDATE ... WHERE used_at IS NULL AND expires_at > now()`.
- Prefilled `destination_address` is on-ramp only and must pass withdrawal-address controls.
- `ramp:session:create` is never user-grantable; only operators issue partner keys. `api_keys.domain_whitelist` is not a framing trust source. Session token: 128-bit random, stored hashed, 5-minute TTL, single use; it grants no authority (not a login, moves no money).
- `return_url` is validated by exact origin against `return_origins`, re-checked at redirect. Partner apps use the system browser; no `window.opener` messaging. `return_origins` are exact `https://host[:port]`, no wildcards, max 5, written only by operators; the session-status read checks `session.partner_id === caller.partner_id`.
- If framing is ever allowed (on-ramp only): exact `frame-ancestors` from the registry, no `X-Frame-Options`, money-out leaves the frame.
