# Merchant Public API — quickstart

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

Law: [`docs/adr/2026-08-07-pay-public-api-law.md`](../adr/2026-08-07-pay-public-api-law.md). Contract: `GET /api/pay/v1/openapi.json` (no auth); it is generated from the running routes and wins over this page.

- Keys: sandbox keys look like `ifc_test_…`, live keys like `ifc_…`; the raw key is shown once. A live key may not name a sandbox rail (`pay.sandbox_rail_refused`); a sandbox key always gets `card-sandbox`.
- Withdrawals and treasury are never on long-lived keys; they need an interactive MFA session.
- A sandbox key reaches the payment routes only (`/payments` and its authorize, capture and refund). Balances, payment links, webhook endpoints and deliveries, and sub-merchant permissions hold live records, so a sandbox key gets `403` `pay.sandbox_key_refused` there.
- Amounts are decimal strings with an explicit `assetId`, canonical (`"1.1"`, not `"1.10"`); compare numerically, never by string equality.
- Every mutating POST needs `Idempotency-Key`, a business key, never a random UUID per attempt. Missing: `400` `pay.idempotency_required`, nothing attempted. Same key, different body: `409` `pay.idempotency_conflict`.
- Refunds: if `refundId` is omitted or blank, the `Idempotency-Key` becomes that refund's identity for that payment, so the same key never refunds twice even after the idempotency record expires. Send a new key or an explicit `refundId` for a second partial refund. The same `refundId` with a different amount is `pay.refund_id_conflict`.
- Capture takes the full authorized amount only (`pay.partial_capture_unsupported`).
- Webhooks: HMAC-SHA256 hex over `timestamp + "." + rawBody` with the signing secret (shown once), in `X-Intafaced-Signature` and `X-Intafaced-Timestamp`; compare in constant time and reject old timestamps. Delivery is at-least-once: dedupe on event `id`. Bodies carry state, never an instruction to charge. A permanently failing endpoint is disabled; after the fix, `POST /api/pay/v1/webhook-endpoints/:id/enable?merchantId=` resets it.
- Branch on the error `code`, never on `message`.
- This surface does not imply a live card acquirer (Class X, `socket.psp-partners`).
