# ADR: pay.public-api

Decision owner: repo owner.

- REST is a translation of the tRPC behaviour; any difference is a defect. No second money book or auth path. `svc-pay` never sees a raw `ifc_` key.
- Webhooks: sign the received bytes; a permanently failing endpoint is disabled and surfaced, never dropped. Event bodies carry state, not instructions. Do not adopt a vendor's error taxonomy.
- Within `/v1` only additive change: a field is never repurposed or narrowed. Lists return `{ items, nextCursor }`, and an omitted `limit` refuses.
- No acquirer relationship is implied; that is the owner's and counsel's. Pricing, limits and rate tiers are the owner's.
