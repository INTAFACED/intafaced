# ADR: pay.public-api

Late layer (OWNER 226), in part: merchant balances and payout/refund of held value apply when the custodial layer is on. Decision owner: repo owner (class M).

- The REST layer is a translation of the existing tRPC behaviour; any difference is a defect. No reimplementation, no second money book, no second auth path in `svc-pay`.
- Auth: `ifc_` API keys exchanged by `svc-edge` for a signed principal; `svc-pay` never sees a raw key.
- Every POST requires `Idempotency-Key` (omitted is 400). Same key and body returns the original; same key with a different body is 409.
- Money on the wire is a decimal string with an explicit asset, never minor units or a number.
- Webhooks: HMAC-SHA256 over `timestamp + "." + raw body` in `X-Intafaced-Signature`; sign the received bytes, not parsed JSON. At-least-once with event id as dedup key. A permanently failing endpoint is disabled and surfaced, never silently dropped. Event bodies carry current state, not instructions.
- Sandbox is a rail posture, not a separate stack; a sandbox rail never moves value in an enforced env (`assertRailMayMoveValue`).
- Errors keep the `pay.*` codes in a stable envelope. Do not adopt a vendor's taxonomy.
- Versioned at `/api/pay/v1`, additive-only within a version. Pre-launch exception (2026-10-16): `GET /v1/payments` and `GET /v1/payment-links` return `{ items, nextCursor }`, `nextCursor` null on the last page; an omitted `limit` refuses. That shape stays after launch.
- Shipping this implies no acquirer relationship (class X: owner and counsel; `socket.psp-partners` open, Hyperswitch killed, ADR #769). Pricing, limits, rate tiers and PayFac are not decided here.
