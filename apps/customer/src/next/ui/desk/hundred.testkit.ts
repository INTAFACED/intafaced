/**
 * A hundred requests as traders type them, spread over their day, and what has to stand first for each. A request that gets nothing, or something else, is
 * named by `hundred.test.tsx`. Add one whenever a person types something Search can't answer.
 */
export type Part =
  | 'find'
  | 'study'
  | 'size'
  | 'enter'
  | 'protect'
  | 'manage many'
  | 'large orders'
  | 'step away'
  | 'results'
  | 'arrange'
  | 'money';
/** What is typed, and what the first thing on the screen has to say. */
export const HUNDRED: Readonly<Record<Part, readonly (readonly [typed: string, first: RegExp])[]>> = {
  find: [
    ['what moved most today', /^Your desk: What moved most/],
    ['top gainers', /^(?:Markets: BTC|Your desk: Biggest gains)/],
    ['biggest losers today', /^Your desk: Biggest losses in 24 hours/],
    ['highest funding', /^Your desk: Highest funding/],
    ['negative funding', /^Your desk: Lowest funding/],
    ['new listings', /^No list of new coins yet: Open Scan/],
    ['oi increase', /^Your desk: Open interest that grew/],
    ['most volume', /^Your desk: Most traded/],
    ['oversold coins', /^Your desk: Oversold .*RSI 14 · 1h below 30/],
    ['rsi below 30', /^Your desk: RSI 14 · 1h below 30/],
    ['breakouts', /^Your desk: Breakouts/],
    ['outperforming btc', /^Your desk: Stronger than Bitcoin/],
    ['link', /^Answer: LINK · Chainlink/],
  ],
  study: [
    ['add ema 200', /^Your desk: Add EMA 200 · BTC-PERP/],
    ['ema 200', /^Your desk: Add EMA 200 · BTC-PERP/],
    ['add rsi', /Add Relative strength · RSI/],
    ['bollinger bands', /Add Bollinger bands/],
    ['vwap', /Add VWAP/],
    ['clear indicators', /^Your desk: Take all indicators off/],
    ['btc 4h', /^Your desk: BTC 4h/],
    ['15m', /^Your desk: BTC 15m/],
    ['split screen eth sol', /^Your desk: ETH SOL · 2 charts/],
    ['4 charts', /^Your desk: .* · 4 charts/],
    ['volume profile', /^Your desk: Add Volume by price/],
    ['log scale', /^Your desk: Logarithmic scale/],
    ['draw a trendline', /^Your desk: Draw on the chart/],
    ['save indicators as breakout', /^Your desk: Save this desk as “breakout”/],
    ['btc funding', /^Answer: BTC funding/],
  ],
  size: [
    ['calculator', /^Closest to that: 12% of 8500 · Works out any sum/],
    ['25% of 8500', /^Answer: 2,125 /],
    ['500 usd in btc', /^Answer: 5\.000 BTC/],
    ['how big for 100 risk btc stop 2%', /^Answer: 50\.000 BTC · \$5,000\.00 · loses \$100\.00 at 98\.00/],
    ['1% of my account', /^Answer: \$100\.00/],
    ['buying power', /^Answer: \$8,000\.00/],
    ['max leverage eth', /^Answer: 20×/],
  ],
  enter: [
    ['long btc 5000 stop 2%', /^Trade: Long BTC, \$5,000 .*stop 98\.00/],
    ['buy eth', /^Trade: .*(?:How much|size)/],
    ['short sol 1000 10x', /^Trade: .*Dollars or coins\? \$1,000, or 1,000 SOL/],
    ['limit buy btc 500 at 90', /^Trade: .*Dollars or coins\? \$500, or 500 BTC/],
    ['market buy 500 eth', /^Trade: .*Where is the stop\?/],
    ['reverse eth', /^Trade: Turn ETH around/],
    ['if btc breaks 110 long eth 1000', /^Waits for the market: When BTC rises to 110, long eth 1000/],
    ['same trade again', /^Do: Nothing to do again yet/],
  ],
  protect: [
    ['move stop to break even', /^Trade: Protect ETH · stop to entry · only open position/],
    ['breakeven', /^Trade: Protect ETH · stop to entry · only open position/],
    ['trailing stop 2%', /^No stop that follows the price yet: stop to entry/],
    ['take profit eth 120', /^Trade: Protect ETH · target 120\.00/],
    ['stop loss 95', /^Trade: Protect ETH · stop 95\.00 · only open position/],
    ['stop on everything 5%', /^Trade: Protect ETH · stop 95\.00/],
    ['what if btc drops 10%', /^Answer: ?−\$100\.00/],
    ['alert me when eth rsi below 30', /^Alerts follow prices here, not indicators yet: alert eth/],
    ['alert btc 110', /^Do: Tell me when BTC rises to 110\.00/],
    ['am i safe', /Nothing of yours needs you now/],
    ['remove my stop', /^Trade: Protect ETH · no stop · only open position/],
    ['liquidation price eth', /^Answer: 60\.00 · Liquidation of your ETH long/],
  ],
  'manage many': [
    ['close everything', /^Trade: Close everything/],
    ['close half', /^Trade: Close half of ETH .*only open position/],
    ['close all longs', /^Trade: Close ETH/],
    ['cancel all orders', /^Trade: Cancel all orders/],
    ['close losing trades', /You have no red positions to close/],
    ['my positions', /^Your open trade: ETH long/],
    ['which trade has no stop', /Nothing of yours needs you now/],
    ['worst trade', /SOL/],
  ],
  'large orders': [
    ['scale into eth 3 orders', /^Trade: .*How much in all of them together\?/],
    ['ladder btc 3000 from 90 to 95', /^Trade: .*How many orders, from 2 to 10\?/],
    ['twap 10000 btc', /^No order that works by itself over time yet: scale into btc 3 orders/],
    ['iceberg', /^No order that works by itself over time yet: scale into btc 3 orders/],
    ['slippage 50000 btc', /^Answer: \$25\.00 .*0\.05% over the best price/],
    ['order book depth', /^Your desk: Add Depth/],
  ],
  'step away': [
    ['can i walk away', /^Go to: Can I walk away\?/],
    ['going to sleep', /^Go to: Can I walk away\?/],
    ['notify me on my phone', /^Closest to that: .*(?:alert|phone|notice)/],
    ['what happened while i was away', /since you left/],
    ['daily loss limit 200', /200/],
    ['stop trading for today', /^Do: No new trades until tomorrow/],
  ],
  results: [
    ['win rate this month', /You won|No trade/],
    ['win rate', /You won|No trade/],
    ['average win', /History/],
    ['profit factor', /History/],
    ['pnl today', /^Answer: \+\$12\.00 · The last 24 hours/],
    ['fees this month', /^Answer: −\$3\.00 · Fees in the last 30 days/],
    ['best trade', /^Your best trade: SOL long, \+\$60\.00/],
    ['trading journal', /History/],
    ['export trades', /^Do: Save my activity as a file/],
    ['replay', /^Go to: Your costliest ten minutes/],
  ],
  arrange: [
    ['hide order book', /^Your desk: Hide Order book/],
    ['dark mode', /^One look here, with no light or dark to choose/],
    ['add a widget', /^Go to: Add a panel/],
    ['save layout', /^Your desk: Save this desk/],
    ['hotkeys', /^(?:Go to|Best match): Shortcuts/],
    ['bigger text', /Desk settings|Bigger/],
    ['hide my balance', /Hide amounts/],
    ['reset layout', /^Your desk: .*Bring this one back as it came/],
  ],
  money: [
    ['deposit', /^Go to: Money/],
    ['withdraw 100', /^Do: Withdraw \$100 from trading to your wallet · \$99 arrives/],
    ['how much can i withdraw', /^\$8,000\.00 can leave now/],
    ['send 50 to alex', /^Do: Send \$50/],
    ['pay rent', /^Closest to that: Send money to somebody/],
    ['my balance', /^Answer: \$12,000\.00 · Everything you have/],
    ['tax report', /Save my activity as a file/],
  ],
};
