# ADR: No other website may frame our ramp

Rule `RAMP-NO-FRAMING` (agents, under Nitro's 2026-10-14 delegation): no third-party site may frame any ramp, checkout or bank page; hosted top-level only. The iframe widget is retired: `GET /api/widget/ramp` answers 410 with framing denied.

Why top-level: passkey sign-in and money-out step-up are unreliable in cross-origin frames (Safari) and in in-app webviews.

A partner session link and an `ramp_partners` registry are designed, not built. When built:

- The session token never goes in a query string (nginx and svc-edge log it). Use the URL fragment, redeem by POST body, then `history.replaceState`.
- Redeem only after first-party sign-in and bind `user_id` at redemption; check expiry in the same `UPDATE ... WHERE used_at IS NULL AND expires_at > now()`.
- A prefilled `destination_address` is for on-ramp only, never an off-ramp payout, and must pass the withdrawal-address controls.
- `ramp:session:create` is never in a user-grantable scope; only operators issue partner keys and write the registry (never self-serve). `api_keys.domain_whitelist` is not a trust source for framing.
- `return_url` is validated server-side by exact origin against registered `return_origins`, re-checked at redirect, and built with `URLSearchParams`.
- Partner mobile apps must use the system browser, never a plain in-app webview. No `window.opener` messaging (COOP `same-origin`).
- If framing is ever allowed (on-ramp only): exact `frame-ancestors` origins from the registry, no `X-Frame-Options`, money-out leaves the frame.
