# svc-blueprint

**The Identity Blueprint (§7.1).** Phase 4.

Persists the profile the Neural Engine derives from onboarding, places the user in a crew, shortlists mentors, composes the share card, and owns §7.2's **export** and **hard delete**. It holds no balances and does not contain the engine or the rasterizer: both are external HTTP deployments behind `NeuralEngineClient` and `CardRenderer`.

## Branding (Doctrine §0.7)

User-facing copy references only Identity Blueprint, Sovereign Intelligence and Neural Engine. In this package no third-party system name appears anywhere (comment, variable, fixture, migration, this README). `src/brand.test.ts` scans the package, README included, and also covers `.sql`, which `pnpm scan:brand` skips.

## API

Owner procedures act on `ctx.principal.userId`, never an id from the input. `cardOf` is the exception: `blueprints.visibility` decides, and denied and missing are the same `not_found`.

`/ready` is process-up. It reports engine and card-renderer state but must not gate on them: the engine adapter starts unusable until its first call, and the card is producible without a rasterizer.

`blueprint` is non-custodial, `minTier: 'none'`: the guard checks scope and region, not verification tier.

## Events

No payload on the bus carries profile content. Consumers read the profile through `packages/contracts` under the user's own authority.

`profiles.blueprint_id` is svc-identity's table (§2), so it is set and cleared by event, never by SQL. `blueprintDeleted` is keyed `blueprint.erase:<userId>:<blueprintId>`, and svc-identity clears the field only when it still matches the payload's blueprintId, so a late duplicate cannot clear a newer blueprint.

## Ledger

None. No `@intafaced/ledger-client` import, ever. `crews.xp` is a `bigint`, not `numeric`, so it cannot be mistaken for a balance; a test asserts no `numeric` column exists. Crew vault money (§33) belongs to the ledger and svc-protocol.

## Engine

`BLUEPRINT_ENGINE_MODE` selects the real or mock engine explicitly. Never fall back to the mock, or to a default profile, when the real engine fails: a fabricated profile places a real person in a crew. The HTTP client does not log the request body and does not retry.

## Determinism

A user who re-runs matching must land in the same crew: the scorer is pure; ties break on crew id; new crew ids and names are derived, never `gen_random_uuid()`; placement short-circuits on existing membership. No `Math.random()` or `Date.now()` on these paths.

The score rewards difference, not similarity. `EMPTY_CREW_SCORE` (6000 bps) makes a poor best crew lose to forming a new one. The mentor heuristic is deliberately different (differ in judgement, match in learning mode); a test fails if it is unified with the crew scorer.

## PII (§10)

Raw session input and birth data are never persisted, logged, traced or put on an event; the absence of a column is the control (`blueprints_profile_no_pii_ck` backs it). `BlueprintSpanAttributes` is a closed type. An export lists crewmates by id and role only.

## Deletion (§7.2)

`erase()` is a hard delete in one transaction. Easy to miss: `mentor_matches` on both columns, crews the departure emptied, and svc-identity's `profiles.blueprint_id` (cleared by event). Erasing twice publishes once.

## Share card (§7.1, §7.2)

Composition (SVG) is ours and always works; the hosted PNG is a rail that may be absent. No renderer failure may produce a URL. `card_asset_url` is written only on a real render, only for the portrait, and only by `card`, never by `export` (a cached, retried query). `mentors` reads `mentor_matches` directly, not through `export()`. The card carries no personal data.

Open owner question: whether a user may put their own display name on the card.
