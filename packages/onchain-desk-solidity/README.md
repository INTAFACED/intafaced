# onchain-desk-solidity: the rule contracts for repeated orders and for stops

[`src/RepeatOrder.sol`](src/RepeatOrder.sol) and [`src/StopOrder.sol`](src/StopOrder.sol) answer one question for CoW Protocol: which order of this customer may trade now? They are used by [`services/svc-onchain-desk`](../../services/svc-onchain-desk/README.md). They are not deployed on any public network and have had no audit.

## What `RepeatOrder` promises

It has no owner, no function that writes, takes no approval and refuses ETH. Nothing in it can be changed after it is created.

It gives an order only if all of this is true:

- **A part is due and its time is open.** Parts start at `firstAt` and then every `every` seconds. Each stays open for `openFor` seconds, never longer than `MAX_OPEN_FOR`.
- **Both tokens have a fresh Chainlink price from at least a minute before the part began.** Too old, zero, negative, from a feed that fails or no longer counts with 8 decimals: the part is skipped and the next one is tried. A round that is missing from the feed says nothing about time, so the one before it counts. With more than 128 missing around that moment there is no price.
- **The customer gets at least that price less their tolerance,** rounded up. The tolerance is never larger than `MAX_TOLERANCE_BPS`. If the customer set a least amount per part (`leastPerPart`) and it is higher, that counts.
- **The market has not run away.** If the newest price is worse for the customer by more than the tolerance once more, or is too old, the order waits. When the price comes back, the same order may trade again.
- **The receiver is the wallet that owns the order account.** The contract asks CoW's factory of order accounts, so nobody else can be paid.

A part gives the same order however often it is asked. That matters: CoW's funding contract pays once for each different order, so an order that changed with every new price would be paid again.

It also has `requireBalance`, which passes only while an order account holds exactly a given amount. Our service puts it in front of a withdrawal, in the same transaction, so that an amount worked out earlier can't be the money of a newer order.

While a trade settles, the contract works out the order once more and refuses any other one, down to a single field.

## What `StopOrder` promises

It holds nothing either, has no owner and no function that writes. Which tokens it knows, their feeds and how old each price may be, it reads from `RepeatOrder`, where nothing can change them.

It gives an order only if all of this is true:

- **Both prices are fresh, each by the age of its own feed.** ETH's may be 2 hours old, the dollar's 25. CoW's own stop contract takes one age for both, so it would have to be the longer one.
- **The newest price is at or below the trigger.** It is compared without rounding.
- **The receiver is the wallet that owns the order account,** and the order hasn't run out.

It is the same order from its first second to its last, sells all of it or nothing, and brings at least `leastAmount`. When the price jumps below that, or is too old, nothing trades.

## Limits

- **It does not know what has traded.** "Once per part" comes from CoW: its settlement contract fills an order once, and its funding contract pays for it once.
- **The amount comes from the start of the part, not from now.** With a tolerance of 1%, a part can trade up to 2% below the newest price.
- **`appData` must differ between two orders of one wallet.** Two parts that are equal in every field are one order to CoW, and only one of them trades. Our service puts the order's own number in it.
- **A new Chainlink phase in the middle of a part** (Chainlink replaces the contract behind a feed) can give that part a second order with another price. The approval still limits the total. `test_a_new_feed_phase_during_a_part_can_give_it_a_second_order` shows it.
- **List only Chainlink's standard price feeds.** Its delayed (SVR) feeds, and a newer type (`DataFeedsCache`) that reports when a price was observed, can show a round late with an earlier time. The contract leaves out the last minute before a part. A longer delay would give one part a second order. The contract cannot tell the two kinds apart; whoever deploys it has to.
- **It does not limit our fee.** The fee is in the text that the order names by its hash (`appData`). The customer still gets at least the amount above, after all fees.
- Feeds must be in dollars with 8 decimals, tokens may have at most 18.
- A new token, feed or limit means a new contract. Running orders keep the old one.

## Build and test

Needs [Foundry](https://getfoundry.sh) 1.5.1 or Docker. The scripts look in `~/.foundry/bin` first, or use the path in `FORGE`, and where it isn't installed they run the same version in Docker. The compiler is fixed at 0.8.28 and is fetched on the first run.

```
pnpm --filter @intafaced/onchain-desk-solidity test
pnpm --filter @intafaced/onchain-desk-solidity contracts:build
```

`test` first checks that `artifacts/` belongs to the source and fails if not. Each fuzz test runs 2,000 times. `contracts:build` writes `artifacts/` again; commit it with the change.

`src/local/` holds a price feed and a market whose prices anybody may set. They exist for the local chain only. Never deploy them.

## Deploying it later

Not before an audit. The constructor of `RepeatOrder` takes four values, and none can be changed afterwards:

| Argument          | Meaning                                                                                          | In the tests                                 |
| ----------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `accounts`        | CoW's factory of order accounts on that network. It decides who the receiver may be              | `0x221c28Ec177CF7da6f837DfD0052Ba8F265Fb4CA` |
| `maxOpenFor`      | The longest a part may stay open, in seconds                                                     | 3600 (TEST)                                  |
| `maxToleranceBps` | The largest tolerance, in hundredths of a percent. 1 to 4999                                     | 500, which is 5% (TEST)                      |
| `tokens`          | A list of two or more: token, its Chainlink dollar feed, and how old the price may be in seconds | USDC 90000, WETH 7200                        |

`maxAge` should be a little more than the feed's own longest pause. The service refuses to start if the feeds, ages or the factory differ from its list in `src/chain/network.ts`, so change both together.

`StopOrder` takes one: the address of that `RepeatOrder`.

Both are made through the [deterministic deployer](https://github.com/Arachnid/deterministic-deployment-proxy) at `0x4e59b44847b379578588920cA78FbF26c0B4956C` with a salt of zero. So each address follows from the contract's code and these values, and it is known before: it stands in [`packages/onchain-desk-contract/src/network.ts`](../onchain-desk-contract/src/network.ts), for the service and for the screen. A change of the code or of a value gives another address, and the local chain of the service's tests refuses to start until that file has it.

The commands for Sepolia, from this folder. They have not been run there. `--account` names a key in Foundry's encrypted store, so no key is typed or printed.

```
SALT=0x0000000000000000000000000000000000000000000000000000000000000000
MAKER=0x4e59b44847b379578588920cA78FbF26c0B4956C
REPEAT=$(cast abi-encode "f(address,uint32,uint16,(address,address,uint32)[])" 0x221c28Ec177CF7da6f837DfD0052Ba8F265Fb4CA 3600 500 "[(0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238,0xA2F78ab2355fe2f984D808B5CeE7FD0A93D5270E,90000),(0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14,0x694AA1769357215DE4FAC081bf1f309aDC325306,7200)]")
STOP=$(cast abi-encode "f(address)" <the address of RepeatOrder in network.ts>)
cast send $MAKER $(cast concat-hex $SALT $(jq -r .bytecode artifacts/RepeatOrder.json) $REPEAT) --rpc-url https://ethereum-sepolia-rpc.publicnode.com --account <name>
cast send $MAKER $(cast concat-hex $SALT $(jq -r .bytecode artifacts/StopOrder.json) $STOP) --rpc-url https://ethereum-sepolia-rpc.publicnode.com --account <name>
```

Then read the values back (`ACCOUNTS`, `MAX_OPEN_FOR`, `MAX_TOLERANCE_BPS`, `sources` for each token), publish the source on the block explorer, and start the service: it finds them by their addresses.

## Licence

MIT. No code is copied from CoW. Its contracts are GPL and LGPL; their source was read, and `src/CowOrders.sol` writes down the shapes of their published interface.
