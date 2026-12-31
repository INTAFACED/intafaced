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
    ['what moved most today', /x/],
    ['top gainers', /x/],
    ['biggest losers today', /x/],
    ['highest funding', /x/],
    ['negative funding', /x/],
    ['new listings', /x/],
    ['oi increase', /x/],
    ['most volume', /x/],
    ['oversold coins', /x/],
    ['rsi below 30', /x/],
    ['breakouts', /x/],
    ['outperforming btc', /x/],
    ['link', /x/],
  ],
  study: [
    ['add ema 200', /x/],
    ['ema 200', /x/],
    ['add rsi', /x/],
    ['bollinger bands', /x/],
    ['vwap', /x/],
    ['clear indicators', /x/],
    ['btc 4h', /x/],
    ['15m', /x/],
    ['split screen eth sol', /x/],
    ['4 charts', /x/],
    ['volume profile', /x/],
    ['log scale', /x/],
    ['draw a trendline', /x/],
    ['save indicators as breakout', /x/],
    ['btc funding', /x/],
  ],
  size: [
    ['calculator', /x/],
    ['25% of 8500', /x/],
    ['500 usd in btc', /x/],
    ['how big for 100 risk btc stop 2%', /x/],
    ['1% of my account', /x/],
    ['buying power', /x/],
    ['max leverage eth', /x/],
  ],
  enter: [
    ['long btc 5000 stop 2%', /x/],
    ['buy eth', /x/],
    ['short sol 1000 10x', /x/],
    ['limit buy btc 500 at 90', /x/],
    ['market buy 500 eth', /x/],
    ['reverse eth', /x/],
    ['if btc breaks 110 long eth 1000', /x/],
    ['same trade again', /x/],
  ],
  protect: [
    ['move stop to break even', /x/],
    ['breakeven', /x/],
    ['trailing stop 2%', /x/],
    ['take profit eth 120', /x/],
    ['stop loss 95', /x/],
    ['stop on everything 5%', /x/],
    ['what if btc drops 10%', /x/],
    ['alert me when eth rsi below 30', /x/],
    ['alert btc 110', /x/],
    ['am i safe', /x/],
    ['remove my stop', /x/],
    ['liquidation price eth', /x/],
  ],
  'manage many': [
    ['close everything', /x/],
    ['close half', /x/],
    ['close all longs', /x/],
    ['cancel all orders', /x/],
    ['close losing trades', /x/],
    ['my positions', /x/],
    ['which trade has no stop', /x/],
    ['worst trade', /x/],
  ],
  'large orders': [
    ['scale into eth 3 orders', /x/],
    ['ladder btc 3000 from 90 to 95', /x/],
    ['twap 10000 btc', /x/],
    ['iceberg', /x/],
    ['slippage 50000 btc', /x/],
    ['order book depth', /x/],
  ],
  'step away': [
    ['can i walk away', /x/],
    ['going to sleep', /x/],
    ['notify me on my phone', /x/],
    ['what happened while i was away', /x/],
    ['daily loss limit 200', /x/],
    ['stop trading for today', /x/],
  ],
  results: [
    ['win rate this month', /x/],
    ['win rate', /x/],
    ['average win', /x/],
    ['profit factor', /x/],
    ['pnl today', /x/],
    ['fees this month', /x/],
    ['best trade', /x/],
    ['trading journal', /x/],
    ['export trades', /x/],
    ['replay', /x/],
  ],
  arrange: [
    ['hide order book', /x/],
    ['dark mode', /x/],
    ['add a widget', /x/],
    ['save layout', /x/],
    ['hotkeys', /x/],
    ['bigger text', /x/],
    ['hide my balance', /x/],
    ['reset layout', /x/],
  ],
  money: [
    ['deposit', /x/],
    ['withdraw 100', /x/],
    ['how much can i withdraw', /x/],
    ['send 50 to alex', /x/],
    ['pay rent', /x/],
    ['my balance', /x/],
    ['tax report', /x/],
  ],
};
