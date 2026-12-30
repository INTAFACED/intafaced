# svc-follow: what following a trader would really have left you

Somebody pastes a trader's public address. The answer says what following them would have left after every cost, next to what the trader made. It reads public data, claims no agreement with the trader, pays nobody and sends no order.

- **The calls** are in `packages/follow-contract`, with three example answers for the screen (`@intafaced/follow-contract/examples`). `pnpm tsx scripts/write-examples.ts` writes them with the real sum, and the test holds them to the service.
- **The sum** is `packages/follow-sum`. It is pure and exact. This service only collects what it needs and puts the answer into words (`src/answer.ts`).
- **Past trades and prices** come from the practice exchange on the same machine (`packages/venue-practice/src/trader-past.ts`), which holds the one line to the real exchange. Their trades and their own result come first, for everybody in the line, and are told at once (`soFar`); the hourly payments and the prices take the minutes. The first look at a trader takes minutes, because it waits behind everything people look at. Past prices are kept (`follow.bars`), so the next trader on the same markets is quicker, and another question about the same trader within six hours takes seconds: it has a line of its own and waits behind nobody who has to be read.
- **Asking again starts nothing new.** A look is made at once and answered with its `id`. The same question gives the same look, and after a stop the service goes on with it, with what it had already read.
- **Which addresses somebody looked at is private to them.** Every row about a trader belongs to one person, somebody else's look is "not there", the log holds no address, and deleting a look deletes what was read for it. After `FOLLOW_KEEP_DAYS` that happens by itself.

| Setting              | What it is                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `FOLLOW_SOURCE_URL`  | The practice exchange on this machine. Blank: every question gets `follow.source_unset`        |
| `FOLLOW_APP_FEE_BPS` | What the app takes of a trade, the owner's to set. Blank: `follow.app_fee_unset`, never a zero |

`/v1/follows` writes down whom somebody follows from now on, by the answer they said yes to. This service sends no order: a run with limits in svc-trade
asks `/internal/wants` what to hold of each market (`wantsSchema` in the contract says the rules), and alone decides what it sends. Nothing asks yet.
