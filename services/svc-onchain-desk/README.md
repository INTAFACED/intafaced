# svc-onchain-desk: orders from a person's own wallet

A signed-in person swaps a coin, waits for a price, buys a little every week or sets a stop, and the money stays in their own wallet until a trade happens. CoW Protocol fills the orders: solvers compete, and its contract on the chain checks that each order is kept. This service says what to sign, passes orders on and shows how they stand. **It never holds money and has no key.** USDC and WETH on Sepolia's chain id only, with test money. Nothing of ours is deployed on a public network and nothing here has had an audit.

Every call and every refusal is written down in [`packages/onchain-desk-contract`](../../packages/onchain-desk-contract), with an example answer for each state a screen has to show.

## The four orders

| Order             | What the person does                                            | What happens                                                                                                                          |
| ----------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Swap, limit order | Allows what the open orders need, then signs the order for free | We hand it to CoW until CoW says yes or no. It trades in one transaction, or runs out                                                 |
| Repeated order    | Sends two transactions: what CoW may take for it, and the order | Our [rule contract](../../packages/onchain-desk-solidity/README.md) gives one order per part. A part leaves the wallet when it trades |
| Stop              | The same                                                        | Once Chainlink's price is at the trigger, it sells everything or nothing. No guarantee: a price can jump past the least amount        |

Before anybody signs, `terms` says what the order gives, what it brings at least, our fee, how many transactions the wallet pays for and when it ends.

## What holds

- **Who asks** comes signed from the front door (`/api/onchain` there). A wallet is somebody's only after it has signed so for that very account, and the newest word counts. For anybody else it isn't there.
- **The chain decides.** Whether an order traded or was cancelled is asked of the contract for every open order, at the newest block we have counted. Reports from the chain only add the amounts and the transaction. A block that may hold something and shows nothing is asked again until somebody tells it. What came after it and may belong to an order in there is kept until then.
- **Approvals** are exactly what the open orders need, the order account's own included. They go up and down with the orders, and `POST /v1/wallets/:wallet/approval` takes away what no open order needs, or all of them. It never raises one: the app does that itself, with the amount in words. An approval of another app is only shown, and ended only with `nothing`.
- **One order stays one.** Its own number is the key: the same signed order sent again is the same order, and `GET /v1/wallets/:wallet/outcomes/:key` says what became of one whose answer got lost.
- **Every trade is told once, with its time.** `GET /v1/wallets/:wallet/trades` lists what the wallet's orders traded, the newest 1,000, for the app's Activity. The time is the block's own, and stays empty until the chain has said it.
- **Money that comes home** ends its orders in the same transaction, for as long as the network could still take their ending back.
- **It goes on without us.** Orders at CoW and on the chain need no service of ours. `relay-only` passes on repeated and stop orders without a database, `without-us` finds the orders of a wallet on the chain and prints the transactions that end everything and bring the money home, and each wallet's view carries the same as `withoutUs`.

- **Frozen is frozen.** Right before anything new goes out, svc-identity is asked whether the wallet's owner froze their account. If so, or if nobody can say, no order is taken, nothing that waits here is handed over and no part of a repeated order is passed on. Cancelling, ending and bringing money home always work, and a stop that sells into dollars goes on without that question.

## Known limits

- A cancellation with a signature asks CoW's order book and is free. A solver who has the order already could still fill it, at its least amount or better, until it runs out. The answer says so (`mayStillTrade`), and the transaction beside it rules that out.
- All repeated and stop orders of a wallet share one order account, which CoW's factory gives. Money that was fetched and not used comes home once every order there in that token is over or stopped.
- A solver can let one order use the money that waits there for another in the same token. Nothing is lost, that other order can't trade, and its note says so.
- When Chainlink puts a new feed behind the same address during a part, that part can get a second order. The approval still limits the total.
- A stop looks at Chainlink's prices, not at every trade. ETH's is written once an hour, or sooner when it moved by more than its feed's threshold. When it is more than two hours old, or the dollar's more than 25, the stop waits.
- Repeated orders need a relay: ours, or anybody who runs `relay-only`. So a freeze here holds back our part alone, and what CoW has already can still be filled. `GET /v1/acting` names all of it, and `acting/end` and an order's cancellation end it for good.
- If a node on a dead branch was ever believed, stop the service, empty `scan_cursor` and `scan_checkpoints`, and start it: everything but the signed orders is read from the chain again.

## Settings

It refuses to start without `IDENTITY_URL` and `INTERNAL_SERVICE_SECRET`, `ONCHAIN_DESK_FEE_BPS` (0 is a decision too), `ONCHAIN_DESK_MAX_OFF_MARKET_BPS` and, the first time, `ONCHAIN_DESK_START_BLOCK`, and names the missing one. Only CoW's order books for the test network, or one on this machine, are taken. Our two contracts have fixed addresses in [`packages/onchain-desk-contract/src/network.ts`](../../packages/onchain-desk-contract/src/network.ts); where they don't stand, repeated orders and stops are refused and the rest works. The rest stands with its meaning in [`src/env.ts`](src/env.ts).

## Tests

```
pnpm --filter "@intafaced/svc-onchain-desk..." run build
pnpm --filter @intafaced/svc-onchain-desk test
```

They need Docker, or Postgres and Foundry's Anvil 1.5.1. `test/memory` plays thousands of random stories on a chain in memory, with bad nodes and replaced blocks; `RUNS` and `SEED` repeat one. `test/e2e` runs the built service on a local chain with the real code of CoW's contracts, WETH and Circle's USDC, read once from the public test network and checked by hash; it is not in this repository because of its licence. The order book, the solver, the market and the price feeds there are ours, and no order has been placed on the public test network.
