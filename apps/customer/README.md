# apps/customer

The customer app (Vite and React). Every screen is in `src/next/` ([how it is built](../../docs/agents/build.md)), and `src/app/` starts it. `src/features/`, `src/data/` and `src/shared/` hold plain code the screens use through the plug: calls, sums, the sign-in and the wallet. How to add a page: [shape.md](../../docs/agents/shape.md).
Types come from a browser-safe `@intafaced/contracts` subpath (add one to `packages/contracts` if none exists); never hand-declare response schemas. Where no contract exists, say so at the top of the file, keep the schema small and tolerant of extra keys, money as decimal strings. The contracts root pulls in server code; narrow a contract schema with `.refine` or `.extend`, never copy its fields.

**Play money says so where it counts** (project-state#5356): where somebody gets their first dollars, on their account, and where it is the reason for an answer or the risk of a move. No screen calls itself a test or a practice (`src/next/wall.test.ts`).

**A page that leaves keeps its address.** `src/next/places.ts` says which page an old link opens now, and what isn't here yet says so. The payment rooms wait in git at the tag `before-purge-2026-12-22` (project-state decision PR #5485), the app before this one at `before-old-app-2026-12-25` (project-state decision PR #5630). Every limit, hold, freeze and sanctions check on the server stays.

## From a desk action to its proof

Start with [which market, chart and ticket a command means](../../docs/agents/product.md). The links below show where to look. A passing test on the revision you’re checking tells you what actually ran.

- **Search** follows a [command](src/next/base/command/command.ts) to the [desk](src/next/ui/desk/Commands.tsx). Check [permission](src/next/live/access.ts) separately from [order review and submission](src/next/live/orders/engine.ts). The [Raycast reader](../raycast/README.md) sees public address data only. It can’t read a private practice account or place an order.
- **Panels and presets** start with [panel kinds](src/next/ui/desk/boxes/kinds.ts), [layouts](src/next/ui/desk/boxes/layout.ts) and [presets and saved groups](src/next/ui/desk/boxes/desks.ts). Follow the group’s market to the [order box](tests/real-app/next-boxes-venue.pw.mjs).
- **Practice fills** come from the [simulated exchange](../../packages/venue-practice/src/engine.ts). Check [fee arithmetic](../../packages/venue-practice/src/fees.ts) against [fee examples](../../packages/venue-practice/src/fees.test.ts). [Replay](src/next/live/replay.ts) tests a [hypothetical outcome](tests/real-app/next-replay-venue.pw.mjs). Neither is evidence of execution on an outside exchange.
- **Wallet transfers** go through [money actions](src/next/live/moves/sending/index.ts). Check [both sides](tests/real-app/next-transfers-venue.pw.mjs) and [a lost reply](tests/real-app/next-pending-venue.pw.mjs). An unanswered transfer is unresolved.
- **Performance** uses the [speed ruler](speed/README.md) to count browser work against a recording. [Browser journeys](tests/real-app/) use [stack helpers](tests/real-app/stack.mjs) and an [isolated test stack](../../tooling/scripts/local-test-stack.mjs).

### Cancel the rest of a partly filled limit

From `apps/customer` in an installed checkout, run the synthetic example with

```sh
node_modules/.bin/vitest run src/next/live/orders/keep.test.ts -t 'says first what stays'
```

In [the fixture](src/next/live/orders/keep.test.ts), buy 1 BTC at 49,000. After 0.4 fills, cancel 0.6. Follow [the protection calculation](src/next/live/orders/keep.ts) back to `stands(x)` and `KEPT`. Both the stop at 48,000 and the target at 52,000 must cover exactly 0.4. The adjacent tests check for duplicate stops and missing replies.

For the browser version, follow [J-derivatives-03 #4](tests/real-app/next-exits-venue.pw.mjs). A target below the long entry must leave `writes` empty. With a valid target, 0.5 of 0.8 ETH fills while BTC is on screen. `protectedPart()` checks a separate reduce-only pair for 0.5 before and after cancellation. The original waiting exits don’t count. Moving the simulated mark through the target must cancel the unused stop and leave no orders for the next position.
