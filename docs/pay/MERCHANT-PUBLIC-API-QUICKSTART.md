# Merchant Public API — quickstart

> **Not current rules (2026-10-17).** AGENTS.md and the code win.

Contract: `GET /api/pay/v1/openapi.json`, generated from the routes; it wins over this page. Law: [`docs/adr/2026-08-07-pay-public-api-law.md`](../adr/2026-08-07-pay-public-api-law.md).

- A sandbox key reaches only `/payments` and its authorize, capture and refund; elsewhere `403` `pay.sandbox_key_refused`. Withdrawals and treasury need an interactive MFA session, never a long-lived key.
- Amounts are canonical decimal strings (`"1.1"`, not `"1.10"`) with an explicit `assetId`; compare numerically.
- `Idempotency-Key` is a business key, never a random UUID per attempt.
- A blank `refundId` takes the `Idempotency-Key` as the refund's identity, so the same key never refunds twice; a second partial refund needs a new key or explicit `refundId`.
- Webhooks are at-least-once: dedupe on event `id`; bodies carry state, never an instruction to charge.
- Branch on the error `code`, never on `message`.
- This surface does not imply a live card acquirer (Class X, `socket.psp-partners`).
