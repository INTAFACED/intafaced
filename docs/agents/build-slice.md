# How to build a journey

A journey is something a person can do from start to end. The old app's journeys left with its screens and walks (project-state decision PR #5630). `docs/roadmap/journeys.json` holds the steps that a walk of today still proves, and main is red when one of them has no walk. The walks of the new app are named `next-<what it proves>.pw.mjs`, with `-venue` before the ending when they trade at the TEST venue; a title that begins with old steps (`J-portfolio-01 #3 and #5 …`) proves those. What a later feature needs has one line in project-state's `product/AFTER-LAUNCH.md`. [`AGENTS.md`](../../AGENTS.md) wins over this page.

## Start with the test

1. **Write the walk first,** in `apps/customer/tests/real-app/next-<what it proves>.pw.mjs`, with one test for each thing the person gets. It checks what they see and get: what happens (an order placed, a balance moved), never exact wording, so a redesign doesn't break the test (the owner, 19 Dec 2026, project-state#5091).
2. **It goes in with the first piece** and fails at the first step that isn't built. Keep the steps that aren't built cheap: stop at once when an earlier step left nothing, and give a check on an unbuilt room a short time limit.
3. **Change what a step checks only when its words say something else,** and say why in the pull request. Never change a step's words to fit the code. When `journeys.json` renumbers steps, rename the titles in the same pull request.
4. **A new step says whether it is about money:** `money: true` when it moves a balance, sends a payment, handles an order or checks that the books agree. A step that doesn't say counts as money. `waits` on a step names what someone outside has to offer before it can pass. The list shrinks, a step gets that mark and a journey gets `after`, only by the owner's decision (held by `tooling/ci/journey-list-guard.mjs`).

## What has to be right the first time

Be fast where a change is cheap later: wording, speed, tidiness inside one module. Be careful where it isn't:

1. **The shape of the data:** stable ids that belong to one user or organisation, money as `numeric` with 18 decimal places, and created and updated times.
2. **The interfaces:** write contracts and events first (`packages/contracts`, `packages/events`), with versions. Apps take their types from the contracts.
3. **Who may do it:** every new endpoint checks that the caller owns what it reads or changes, and asks for a second confirmation of identity on a sensitive action. This has been the most common real bug. What a refusal may name: [the decision](../adr/2026-08-04-authority-and-refusal-shape.md).
4. **The front end:** a screen that exists keeps its own shell and parts; a new one is built in `apps/customer/src/next/`, and its look is open ([design](../../.claude/rules/design.md)). Keep the single catalogue of refusals. How to add a page to today's front: [shape.md](shape.md), part 4.
5. **Honest states:** refuse with a typed error from the first commit. When an outside provider is missing, that part refuses and the rest is built in full. When an owner setting on the journey's path is blank, put a value marked TEST in `tooling/profiles/test-owner-values/<service>.json`; the customer's screen never says TEST. A service's settings for the local stack are in `tooling/scripts/local-stack-services/<name>.mjs`.
6. **Reuse:** search the shared packages before you write a helper. When the same thing is worked out in two places, fix it in one shared place. Build what the step asks and rewrite nothing on the side.

## Finish

- **The proof** is the journey's steps passing in the Real-app journeys run on `main`, after the merge. Until the launch no pull request waits for a journey (`tooling/ci/phase.mjs`), so run one you wrote or changed by hand on your branch. From the launch CI runs on a pull request the journeys of the critical flows it touches, those it changes and those its title names, and every launch journey when it changes 100 product files or more (`tooling/ci/journey-pick.mjs`). If no run can prove a step, say exactly why. Any other test you keep passes the [keep bar](testing.md).
- **The title** is `<service>: <journey> <what a person gets> (<steps>)`.
- **Prefer new files** that the area's own routes or router picks up, so that a shared file changes by one line.
