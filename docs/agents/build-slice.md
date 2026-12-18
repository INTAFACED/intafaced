# Build slice

- Order: `docs/roadmap/journeys.json`. A new slice a step names: add `{ id, touches }` to `slices.json` (the money checks read it).
- Test first: `apps/customer/tests/real-app/<id>.pw.mjs` (`<id> #<n>` matching `journeys.md`).
- Bar: `numeric` 18dp; versioned `packages/contracts`/`events`; caller ownership+step-up; typed refusals; TEST settings in `tooling/profiles/test-owner-values/<service>.json`.
- Proof: CI green on head ([`testing.md`](testing.md)).
