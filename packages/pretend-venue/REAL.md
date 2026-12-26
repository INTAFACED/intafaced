# How far the answers were checked against the real venue

On 23 December 2026, with 60 public reads from Hyperliquid's test network, its documentation, and for
one point a public bug report. The recorded answers are in `test/real/`, shortened, with made-up
addresses, hashes and order numbers. `test/info.test.ts` compares every field's name and kind with
them.

## Compared

| Type                                                                                | Fields and kinds | Also checked on real numbers                                                                                                        |
| ----------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `clearinghouseState`                                                                | yes              | value, raw dollars, margin, maintenance margin, return on equity, liquidation price; an unknown address is an empty account         |
| `meta`, `metaAndAssetCtxs`, `allMids`, `l2Book`                                     | yes              | delisted markets are in the first three; 20 levels a side; an unknown market is HTTP 500 with the body `null`                       |
| `historicalOrders`, `orderStatus`                                                   | yes              | a row for each state an order had; newest first; 2,000 rows                                                                         |
| `openOrders`, `frontendOpenOrders`                                                  | yes              | stops that wait; `openOrders` has `reduceOnly` only when it is true                                                                 |
| `userFills`, `userFillsByTime`                                                      | yes              | newest and oldest first; both ends of the range are included; 2,000 rows. `builderFee` and `liquidation`: documentation and library |
| `userFunding`, `fundingHistory`                                                     | yes              | 500 rows, oldest first                                                                                                              |
| `userNonFundingLedgerUpdates`                                                       | yes, 19 kinds    | **2,000 rows, not 500** (two accounts); oldest first; `startTime` can be left out                                                   |
| `activeAssetData`, `spotClearinghouseState`                                         | yes              | how much can be traded; only empty coin balances                                                                                    |
| `extraAgents`, `userAbstraction`, `userRole`, `maxBuilderFee`                       | yes              | an API wallet that ran out is `missing`; the role `agent` itself: documentation only                                                |
| `referral`, `userFees`, `userRateLimit`, `portfolio`, `exchangeStatus`, `perpDexs`  | yes              | `referral` has no `time`; the stage `needToTrade`: library only                                                                     |
| `webData2`, `spotMeta`, `delegatorSummary`, `userVaultEquities`, `approvedBuilders` | **no**           | from the library's types, and what our own features read                                                                            |
| `allPerpMetas`, `twapHistory`, `userTwapSliceFills`, `userTwapSliceFillsByTime`     | **no**           | the same; the last three are always empty                                                                                           |

An unknown `type` or a missing `user` is HTTP 422 with the text "Failed to deserialize the JSON body
into the target type". Another perps exchange that does not exist is HTTP 500 with `null`.

## The three open questions

**Names in the ledger: confirmed** for 19 kinds, read from real accounts. `accountActivationGas` and
`perpDexClassTransfer` are only in the documentation ("L1 data schemas", which can be out of date).
`rewardsClaim`, `send`, `spotTransfer`, `spotGenesis`, `cStakingTransfer` and `borrowLend` have
`amount`, never `usdc`. Not confirmed: whether the `usdc` of a `withdraw` already has its fee taken
off, and which money `borrowLend` and `activateDexAbstraction` move.

**What a 429 looks like: partly.** Status 429 with the body `null`: a bug report on the venue's own
Python library (issue 28) says so, and that library has a line for it. **Not confirmed: whether there
is a `Retry-After`** (neither the documentation nor that library mentions one), and how long one is
kept off. The documentation says only 1,200 a minute for each address. A feature must be able to live
without the header.

**Liquidation price and maintenance margin: confirmed.** We compared 30 positions in nine readings of six ordinary accounts, shared and isolated. The documented formula gave the venue's own answer for
29: 14 prices, to about seven digits, and 15 times "none". One of the prices came out only with margin
tiers. For the 30th, the real price was far away from the formula, as if money outside the perps
account stood behind it. The maintenance margin was right in every reading. A seventh account, a very
large one, has a higher highest leverage than the markets have, and fits the formula with that. Two
recorded accounts are rebuilt in the test.

## Seen on the way

- The first transfer to an address without an account costs 1 USDC. With `usdSend` it comes **out of the
  amount**: 101 left, 100 arrived, and both sides list `usdc` "101.0" with `fee` "1.0" (24 December
  2026, one transfer of our own). With a `send` from the spot balance it came on top: 200 arrived, and
  the row says 200 and a fee of 1. What happens to a `usdSend` of less than the fee was not tried.
- An immediate order that was filled only partly ends as **`filled`**, and `sz` is what was not
  filled. Taking `filled` for "all of it" is wrong.
- A stop that goes off keeps its number and becomes a plain order: `triggerCondition` "Triggered",
  `isTrigger` false, a new `timestamp`. The history has three rows for it.
- A stop sent together with an entry that still rests is in `frontendOpenOrders` twice: as a row of
  its own, and in the entry's `children`.
- A stop for "the whole position" has size `0.0`.
- A liquidation is an order of type "Market" with `tif` "LiquidationMarket", and has no `open` row.
- The money that can be taken out is the shared value without the larger of the margin and a tenth of
  the positions, and without what resting orders need. The tenth was exact on one account. How
  exactly orders count is our guess, near but not equal to the one real account we tried.

## Where the pretend venue is still kinder or simpler

- One margin tier for each market. The real test network has up to three, and they start at 10,000
  dollars.
- The engine takes no margin for resting orders when it checks a new one.
- A liquidation closes everything at the mark. The real one sells a fifth of a position above
  100,000 dollars (10,000 on the test network), into the book, and can end with the liquidator vault.
- An attached stop is never shown before its entry is filled; `children` is always empty.
- What becomes of a stop the book could not fill whole is not known. Here it ends as `canceled`.
- All money is perps money: no coins, no pooled account, no vaults, no staking, no other exchanges.
- The mark is also the oracle price; `premium` is always zero. The middle price is a little off the
  exact middle on purpose.
- Every level of the book is one order, and `nSigFigs`, `mantissa` and `aggregateByTime` are ignored.
- Old funding stays hourly. The real one is merged into days after a while (`nSamples`).
- `unclaimedRewards` is always zero. Whether the real one counts builder fees was not checked.
- The recorded shapes are from the test network. Mainnet was not asked.
