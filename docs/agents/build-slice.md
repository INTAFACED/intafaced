# Build a journey

`AGENTS.md` wins. Build slices (`docs/roadmap/slices.json`, `docs/roadmap/journeys.json`) in dependency order; refuse `later` dependencies with typed codes.

## Pick
1. **Test first:** `apps/customer/tests/real-app/<journey id>.pw.mjs`, ≥1 test/step `<journey id> #<n>` matching `operation-zero/modules/<module>/acceptance/journeys.md`; fails fast at first unbuilt step. Alter checks only per spec (explain in PR); rename when `journeys.json` renumbers.
2. **Spec** (`operation-zero/<spec field>`): verify `file:line` vs main; drop already-built work.

## Bar (right first time)
1. **Data:** stable ids, user/org-scoped, `numeric` 18dp money, timestamps.
2. **Interfaces:** versioned `packages/contracts`, `packages/events` first.
3. **Ownership:** verify caller ownership + step-up on sensitive actions.
4. **Front end:** shell, tokens, shared components, refusal catalogue; routes in `apps/customer/src/app/rooms/<area>.ts`.
5. **Honest states:** typed refusals commit 1; allowlisted missing-rail notice; TEST owner settings in `tooling/profiles/test-owner-values/<service>.json`, stack env in `tooling/scripts/local-stack-services/<name>.mjs`.
6. **Proof & scope:** CI Real-app journeys green on head; extra tests clear [`testing.md`](testing.md); reuse shared packages, spec only.

## Ship
Title: `<service>: <journey> <outcome> (<steps>)`. Wire via area routes/router (1-line root diff). Built = green on main.
