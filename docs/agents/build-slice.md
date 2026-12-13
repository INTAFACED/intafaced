# Build a journey

`AGENTS.md` wins. Slices: `docs/roadmap/slices.json`; journey steps (`docs/roadmap/journeys.json`) name slices—build in dependency order, refusing `later` dependencies with typed codes.

## Pick

1. **Test first:** `apps/customer/tests/real-app/<journey id>.pw.mjs`, ≥1 test/step titled `<journey id> #<n>` matching `operation-zero/modules/<module>/acceptance/journeys.md`. Lands with slice 1 failing at first unbuilt step (fail fast, short timeouts). Alter checks only per spec (explain in PR); rename titles when `journeys.json` renumbers.
2. **Spec** (`operation-zero/<spec field>`): verify `file:line` vs main; drop built work, note it.

## Bar

Fast on copy/perf/tidiness; right first time on:

1. **Data:** stable ids, user/org-scoped, `numeric` 18dp money, created/updated timestamps.
2. **Interfaces:** versioned `packages/contracts`, `packages/events` first; apps use contract types.
3. **Ownership:** verify caller ownership and step-up on sensitive actions.
4. **Front end:** shell, tokens, shared components, refusal catalogue; routes in `apps/customer/src/app/rooms/<area>.ts`.
5. **Honest states:** typed refusals commit 1; missing rail/vendor shows allowlisted notice. Blank owner settings: labelled TEST in `tooling/profiles/test-owner-values/<service>.json`; stack env in `tooling/scripts/local-stack-services/<name>.mjs`.
6. **Proof:** CI Real-app journeys green on head; extra tests clear [`testing.md`](testing.md). Explain if CI cannot prove.
7. **Scope:** reuse shared packages; spec only.

## Ship

Title: `<service>: <journey> <outcome> (<steps>)`. Wire new files via area routes/router (1-line root diff). Built = green on main.
