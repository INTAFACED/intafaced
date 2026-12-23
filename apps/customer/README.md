# apps/customer

The customer app (Vite and React). A new screen is built in `src/next/` ([its page](src/next/AGENTS.md)). Today's rooms are in `src/features/<area>/`. How to add a page there: [shape.md](../../docs/agents/shape.md), part 4. Feature-registry status is proof state, never visibility.
Types come from a browser-safe `@intafaced/contracts` subpath (add one to `packages/contracts` if none exists); never hand-declare response schemas. Where no contract exists, say so at the top of the file, keep the schema small and tolerant of extra keys, money as decimal strings. The contracts root pulls in server code; narrow a contract schema with `.refine` or `.extend`, never copy its fields.

**Practice money says so** (project-state decision PR #5418). While the venue says `practice`, `shared/PracticeMark.tsx` stands in the bar of every page and beside every balance, order and review, and nothing offers to deposit or withdraw that money. A new place that shows a trading balance, a position or an order takes the mark too. While the real prices are away, `trade/venue/prices-away.ts` says how old the last one is and lets only a cancel through.

The payment rooms the beta hid (the merchant portal, hosted checkout, Pay's send, request, bills and global sends, and the custodial deposit and withdrawal pages under `/uc`) left the app and wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5485). Their old addresses open the pages named in `src/app/gone-rooms.ts`. Every limit, hold, freeze and sanctions check on the server stays.

**A page that leaves keeps its address.** Its row in `src/app/gone-rooms.ts` names the page an old link opens instead. Lessons, mining, the bot builders' practice account and nine leftover pages left this way (project-state decision PR #5485).
