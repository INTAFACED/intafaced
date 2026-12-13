# ADR: pay:write / KYB grant mechanism shape (D26-P0-08)

- Issuance of merchant `pay:*` scopes is owner-sealed (Nitro, DIRECTION §8 item 4), refuse-closed until the owner names grantor, predicates, sandbox vs live and revocation.
- `issueMerchantPayScopes` is the single issuer; scope issuance and the KYB money gate (`pay.kyb_required`) are independent: approving KYB never grants `pay:*`, holding `pay:write` never skips KYB.
- `issueMerchantPayScopes` issues the four merchant acquiring scopes: `pay:read`, `pay:write`, `pay:refund`, `pay:payout`. Only callers such as `svc-identity`, the ops desk or an onboarding worker may call it. It refuses closed with a stable residual string (stub `assertMerchantPayScopeGrantAllowed`) until the owner law is published.
- Agents never add `pay:*` to `SESSION_SCOPE_LIST`, auto-grant on `merchant.create`, `submitKyb` or `decideKybStub`, or mint keys with `pay:*`. Sub-merchant `submerchantPermission.grant` is a tree permission under an already-scoped merchant, never platform `pay:*` issuance.
