# svc-blueprint

**The Identity Blueprint.** Persists the profile the Neural Engine derives from onboarding, places the user in a crew, shortlists mentors, composes the share card, and owns its export and hard delete.
User-facing copy references only Identity Blueprint, Sovereign Intelligence and Neural Engine; no third-party system name appears anywhere in this package, this README included (`src/brand.test.ts`).

## API

Owner procedures act on `ctx.principal.userId`; `cardOf` is decided by `blueprints.visibility`, denied and missing both `not_found`. `/ready` is process-up and must not gate on engine or renderer state: the HTTP engine adapter is unusable until its first profile call, so gating on it would never admit the pod, and a missing rasterizer must not take onboarding down over a share image.

## Events

No bus payload carries profile content. `profiles.blueprint_id` is svc-identity's: set and cleared by event only, and `blueprintDeleted` clears it only if it still matches the payload's blueprintId.

## Ledger

None. No `@intafaced/ledger-client` import, ever; `crews.xp` is a `bigint` so it cannot be mistaken for a balance.

## Rules

- Never fall back to the mock engine or a default profile when the real one fails: a fabricated profile places a real person in a crew.
- Matching is deterministic: no `Math.random()` or `Date.now()`, no `gen_random_uuid()` for crew ids. The mentor heuristic is deliberately different from the crew scorer; a test fails if unified. Scoring rewards difference, not similarity; a crew scoring below `EMPTY_CREW_SCORE` loses to forming a new one, so nobody lands in a crew of clones.
- PII: raw session input and birth data are never persisted, logged, traced or put on an event.
- Erase also covers `mentor_matches` on both columns, crews the departure emptied, and `profiles.blueprint_id` by event.
- `card_asset_url` is written only on a real render, only by `card`, never by `export`. Every rasterizer failure returns `unavailable`, never a URL or a throw: a fabricated URL would reach `og:image`. The card carries no personal data or caller text, so it is public-safe and cannot render arbitrary strings.
- Open owner question: whether a user may put their own display name on the card.
- The engine (`BLUEPRINT_ENGINE_URL`) and the card rasterizer (`BLUEPRINT_CARD_RENDERER_URL`) are external deployments; this service holds only their client interfaces and never rasterizes.
- Known limit at Drop I: `onboard` reads every open crew and writes in one `serializable` transaction (`maxAttempts: 5`), so simultaneous onboarding aborts and retries. Fix in order: bound candidates by deterministic `ORDER BY`+`LIMIT`; lock per crew at read committed; queue placement behind the reveal.
