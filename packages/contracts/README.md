# @intafaced/contracts

Shared tRPC procedure definitions, Zod wire schemas, caller builders, and service-auth/step-up helpers used across services and apps.

- `procedures:write` updates `src/procedure-registry.ts` only; dead Rust schema exports and convenience tooling tests were removed per project-state decision PR #5314.
- Retired zero-caller contract modules and unused-schema tests left the tree and wait in git at tag `before-purge-2026-12-25` (project-state decision PR #5314).
