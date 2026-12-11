# svc-blueprint

**The Identity Blueprint (§7.1).** Persists the profile the Neural Engine derives from onboarding, places the user in a crew, shortlists mentors, composes the share card, and owns §7.2's export and hard delete.
User-facing copy references only Identity Blueprint, Sovereign Intelligence and Neural Engine (Doctrine §0.7); no third-party system name appears anywhere in this package, this README included (`src/brand.test.ts`).

## API

Owner procedures act on `ctx.principal.userId`; `cardOf` is decided by `blueprints.visibility`, denied and missing both `not_found`. `/ready` is process-up and must not gate on engine or renderer state.

## Events

No bus payload carries profile content. `profiles.blueprint_id` is svc-identity's (§2): set and cleared by event only, and `blueprintDeleted` clears it only if it still matches the payload's blueprintId.

## Ledger

None. No `@intafaced/ledger-client` import, ever; `crews.xp` is a `bigint` so it cannot be mistaken for a balance.

## Rules

- Never fall back to the mock engine or a default profile when the real one fails: a fabricated profile places a real person in a crew.
- Matching is deterministic: no `Math.random()` or `Date.now()`, no `gen_random_uuid()` for crew ids. The mentor heuristic is deliberately different from the crew scorer; a test fails if unified.
- PII (§10): raw session input and birth data are never persisted, logged, traced or put on an event.
- Erase (§7.2) also covers `mentor_matches` on both columns, crews the departure emptied, and `profiles.blueprint_id` by event.
- `card_asset_url` is written only on a real render, only by `card`, never by `export`.
- Open owner question: whether a user may put their own display name on the card.
