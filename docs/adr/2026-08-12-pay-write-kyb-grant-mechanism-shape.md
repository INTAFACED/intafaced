# ADR: pay:write / KYB grant mechanism shape (D26-P0-08)

- Issuance of merchant `pay:*` scopes is owner-sealed (Nitro, DIRECTION §8 item 4). It stays refuse-closed until the owner names grantor, predicates and revocation (`2026-08-15-pay-write-grantor-refuse-until-named.md`).
- `issueMerchantPayScopes` is the single operation that issues the four merchant acquiring scopes (`pay:read`, `pay:write`, `pay:refund`, `pay:payout`). Only callers such as `svc-identity`, the ops desk or an onboarding worker may call it; they must not append `pay:*` to session tokens ad hoc. It refuses closed with a stable residual string (stub `assertMerchantPayScopeGrantAllowed`) until the owner law is published.
- Two separate layers: A is scope issuance (`issueMerchantPayScopes`), B is the KYB money gate (`pay.kyb_required` under live-only). Neither invents the other's outcome. Approving KYB never grants `pay:*`; holding `pay:write` never skips KYB.
- The owner must publish: who may invoke the grantor, the KYB predicate per scope, sandbox versus live grants, and revocation. Until then the grant refuses and names DIRECTION §8 item 4.
- Agents must not: add `pay:*` to `SESSION_SCOPE_LIST`; auto-grant on `merchant.create`, `submitKyb` or `decideKybStub`; treat `submerchantPermission.grant` as platform issuance; mint API keys with `pay:*` for principals never granted.
