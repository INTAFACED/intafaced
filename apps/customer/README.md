# apps/customer

The customer app (Vite and React). Every screen is in `src/next/` ([its page](src/next/AGENTS.md)), and `src/app/` starts it. `src/features/`, `src/data/` and `src/shared/` hold plain code the screens use through the plug: calls, sums, the sign-in and the wallet. How to add a page: [shape.md](../../docs/agents/shape.md), parts 2 and 4.
Types come from a browser-safe `@intafaced/contracts` subpath (add one to `packages/contracts` if none exists); never hand-declare response schemas. Where no contract exists, say so at the top of the file, keep the schema small and tolerant of extra keys, money as decimal strings. The contracts root pulls in server code; narrow a contract schema with `.refine` or `.extend`, never copy its fields.

**Play money says so where it counts** (project-state#5356): where somebody gets their first dollars, on their account, and where it is the reason for an answer or the risk of a move. No screen calls itself a test or a practice (`src/next/wall.test.ts`).

**A page that leaves keeps its address.** `src/next/places.ts` says which page an old link opens now, and what isn't here yet says so. The payment rooms wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5485), the app before this one at `before-old-app-2026-12-25` (project-state decision PR #5630). Every limit, hold, freeze and sanctions check on the server stays.
