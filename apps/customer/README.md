# apps/customer

The customer app (Vite and React). Repo-wide rules are in the root `AGENTS.md`.

## Where screens and rooms go

Every room goes in `apps/customer/src/features/<area>/`; a top-level screen whose id is in `apps/customer/src/app/screens.ts` is its feature's `screen/` folder (the ones `tooling/shape/feature-folders.mjs` lists as waiting stay in `apps/customer/src/screens/<id>/`). A room is routed from its area's routes file. Feature-registry status is proof state (blocked = reachable, not yet proven live), never visibility. Add a new screen id to `ScreenId` in `apps/customer/src/app/screen-types.ts` first.

## Types from the contracts

- New screens take their types from `@intafaced/contracts`; do not declare response schemas by hand. A call is made with `api.call(RECORD, input)` ([`docs/agents/shape.md`](../../docs/agents/shape.md), rule 1).
- The contracts root pulls in server code. Import only a browser-safe subpath such as `@intafaced/contracts/identity`; if none exists, add a subpath export to `packages/contracts` (`browser-entry-closure.check.mjs` proves it).
- Narrow with `.refine` or `.extend`; never copy fields.
- Where no contract exists yet, say so at the top of the file and keep the hand-written schema small, tolerant of extra keys, with decimal strings for money.
