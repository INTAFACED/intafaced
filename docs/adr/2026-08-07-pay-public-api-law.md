# ADR: pay.public-api

Later: custody (OWNER 226), in part: merchant balances and payout/refund of ledger-held value apply when the custodial layer is on; the rest holds at launch. Decision owner: repo owner (class M).

- REST is a translation of the existing tRPC behaviour; any difference is a defect; no second money book or auth path. `svc-pay` never sees a raw `ifc_` key.
- Webhooks: sign the received bytes; a permanently failing endpoint is disabled and surfaced, never dropped. Event bodies carry state, not instructions. Do not adopt a vendor's error taxonomy.
- Pre-launch exception (2026-10-16): `GET /v1/payments` and `/v1/payment-links` return `{ items, nextCursor }`; an omitted `limit` refuses; stays after launch. Otherwise within `/v1` only additive change: a field is never repurposed or narrowed.
- No acquirer relationship implied (class X: owner and counsel; `socket.psp-partners` open, Hyperswitch killed, ADR #769). Pricing, limits, rate tiers, PayFac not decided.
