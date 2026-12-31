# @intafaced/spendable

What somebody can spend now without an open trade paying for it. One calculation for the screen and the services. It reads nothing, sends nothing and has no clock.

| Ask                            | With                                                                         | Get                                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `spendable(pockets)`           | Spending with its holds and bills, savings, the wallet with what is promised | the number, what of it a card can take, its parts, and what couldn't be read                          |
| `payFrom(pockets, amount, by)` | the same                                                                     | which pocket pays how much, or how much is missing                                                    |
| `leaves(sight, way)`           | one look at the trading account, and what the exchange lets go               | the most that may leave trading, what holds back the rest, and the one stop that would let more leave |
| `mayLeave(sight, way, out)`    | the same, right before the money moves                                       | yes or no for this one amount                                                                         |

- **The rule for trading:** every open trade still reaches its stop before a forced close, with each stop filled ten percent past its price, and the fees and funding of a day paid. It is the judge of "Can I walk away?" (`src/night/`), so the two can't disagree. The exchange's own figure only asks whether the trades hold now.
- **What may leave trading is never part of the number.** It takes a yes of its own and minutes.
- **`null` means that nobody knows.** Show it as unread, never as zero.
- Amounts are `bigint` with 18 decimals (`@intafaced/money-math`). What may leave is rounded down to a cent.

`src/replay.test.ts` plays made-up accounts on the real prices of 4 December 2026 and holds that nobody is closed by force because of what left.
