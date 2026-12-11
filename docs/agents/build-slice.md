# Build a journey

How a builder applies `AGENTS.md` to one journey; `AGENTS.md` wins. A slice is one row of `docs/roadmap/slices.json`; a journey's steps in `docs/roadmap/journeys.json` name its slices: build them in dependency order, and where you reach one in a slice's `later` list, refuse with a typed code.

## Pick

1. **Write the journey's test first:** `apps/customer/tests/real-app/<journey id>.pw.mjs`, at least one test per step titled `<journey id> #<n>` (one per slice's part where several serve a step), each checking what the step's text in project-state `operation-zero/modules/<module>/acceptance/journeys.md` says the person sees and gets. It lands with the first slice's PR, failing at the first unbuilt step. Keep unbuilt steps cheap: throw at once when an earlier step left nothing, and give a check on an unbuilt room a short timeout. Change a step's checks only where its text says otherwise, saying why in the PR body; when `journeys.json` renumbers steps, rename the titles in the same PR.
2. **Read the slice's spec** (project-state `operation-zero/<spec field>`, the section headed with its id) and re-check every `file:line` it cites against today's main; drop what is already built and say so.

## The bar

Fast on what is cheap to change later (copy, performance, tidiness inside a module), right first time on what is expensive:

1. **Data shape:** stable ids, scoped to the owning user or org, money as `numeric` with 18 decimal places like the service's existing columns, created and updated timestamps.
2. **Interfaces:** contracts and events first (`packages/contracts`, `packages/events`), versioned; apps take their types from contracts.
3. **Ownership:** every new endpoint checks that the caller owns what it reads or changes, and asks for step-up on sensitive actions: the most common real bug in past reviews.
4. **Front end:** the shell, tokens, shared components and the one refusal catalogue; a new room's route goes in `apps/customer/src/app/rooms/<area>.ts`.
5. **Honest states:** typed refusals from the first commit; a missing rail or vendor refuses with the allowlisted notice while the rest is built in full. An owner setting blank on the journey's path gets a labelled TEST value in `tooling/profiles/test-owner-values/<service>.json`; a service's local stack env lives in `tooling/scripts/local-stack-services/<name>.mjs`.
6. **Proof:** the steps it serves passing in the Real-app journeys run CI makes on the exact head: their journey tests are the slice's tests, and any other test it keeps clears the keep bar ([`testing.md`](testing.md)). If that run can't prove it, say exactly why.
7. **Reuse and scope:** search shared packages before writing a helper; build the slice as specced, no drive-by rewrites.

## Ship

Title: `<service>: <journey> <what a person gets> (<steps>)`. Prefer new files registered through the area's own routes or router, so a shared root file changes by one import line. A journey is built when its steps pass on the stack built from main, not when a PR merges.
