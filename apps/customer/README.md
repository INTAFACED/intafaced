# apps/customer

The customer app (Vite and React). Rules for the whole repo are in the root `AGENTS.md`; this file holds the few that are only about this app.

- Run: `pnpm --filter @intafaced/customer dev`. Tests: `pnpm --filter @intafaced/customer test`. Typecheck: `pnpm --filter @intafaced/customer typecheck`.

## Where screens and rooms go

Every room goes in `apps/customer/src/features/<area>/`; a top-level screen whose id is in `apps/customer/src/app/screens.ts` is its feature's `screen/` folder (`apps/customer/src/features/<id>/screen/index.tsx`; the ones `tooling/shape/feature-folders.mjs` lists as waiting stay in `apps/customer/src/screens/<id>/`). A room is routed from that area's routes file (`rooms.tsx` in money, `<Area>Routes.tsx` elsewhere); feature-registry status is proof state (blocked = reachable, not yet proven live), never visibility. The merchant portal is `apps/customer/src/features/pay/portal/`. Add a new screen id to `ScreenId` in `apps/customer/src/app/screen-types.ts` first.

## Types from the contracts

New screens take their types from `@intafaced/contracts`. Do not declare response schemas by hand.

- A call is made from its record with `api.call(RECORD, input)`: [`docs/agents/shape.md`](../../docs/agents/shape.md), rule 1.
- The contracts root pulls in server code. Import only a browser-safe subpath such as `@intafaced/contracts/identity`. If the schema you need has none, add a subpath export to `packages/contracts` in the journey's PR or its own (`browser-entry-closure.check.mjs` there proves it).
- Narrow with `.refine` or `.extend` on the contract schema. Never copy its fields.
- Where no contract exists yet, say so at the top of the file and keep the hand-written schema small, tolerant of extra keys, and with decimal strings for money.


