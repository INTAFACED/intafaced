/**
 * "What is a stop loss", "what does short mean", "how does funding work": the words of trading in one plain line each, for whoever meets one here for the
 * first time. Only a question about the word itself is answered: "what is my margin" and "margin" stay the person's own figure.
 */
const TERMS: readonly (readonly [said: string, title: string, note: string])[] = [
  [
    'stops?(?:[- ]?loss(?:es)?)?|sl|auto-?(?:sell|exit|buy)',
    'A stop',
    'It closes your trade at the price you choose, so you know about how much you can lose. In a fast market it may fill a little worse.',
  ],
  ['trailing stops?', 'A stop that follows', 'It stays behind the price at the distance you choose. It only ever moves in your favour.'],
  [
    '(?:profit |price )?targets?|take[- ]?profits?|tp',
    'A target',
    'It closes your trade at the better price you choose, and takes the profit without you watching.',
  ],
  [
    'leverage',
    'Leverage',
    'How much larger your trade is than the money behind it. At 10×, a move of 1% makes or loses about 10% of that money.',
  ],
  ['margin', 'Margin', 'The part of your money that is held behind an open trade. It is free again when the trade closes.'],
  [
    '(?:isolated|cross)(?: margin)?|(?:isolated (?:and|vs|or) cross|cross (?:and|vs|or) isolated)(?: margin)?',
    'Isolated and cross',
    'Isolated: only the money behind this one trade can be lost on it. Cross: all your free trading money stands behind it.',
  ],
  [
    'liquidations?|(?:getting |being |to (?:get|be) )?liquidated|liquidation price',
    'Liquidation',
    'When a trade has nearly used up the money behind it, the exchange closes it. A stop closes it earlier, with less lost.',
  ],
  [
    'funding(?: rates?| fees?| payments?)?',
    'Funding',
    'With futures, one side pays the other a small amount every hour. It keeps their price close to the price of the coin.',
  ],
  ['(?:a |go(?:ing)? )?long(?: position| trade)?', 'Long', 'A trade that makes money when the price rises.'],
  ['(?:a |go(?:ing)? )?short(?:ing| position| trade| selling)?', 'Short', 'A trade that makes money when the price falls.'],
  ['limit orders?', 'A limit order', 'It waits until the market comes to your price, and never gets a worse one.'],
  ['market orders?', 'A market order', 'It goes at once, at the best prices there are right now.'],
  ['slippage', 'Slippage', 'The difference between the price you see and the one you get. It grows with the size of your order.'],
  ['(?:bid[- ]ask )?spread', 'The spread', 'The gap between the best price to buy and the best price to sell.'],
  ['open interest|oi', 'Open interest', 'All the futures trades that are open in a market, added up.'],
  [
    'perps?|perpetuals?|(?:perpetual )?futures?(?: contracts?)?',
    'Futures',
    'Trades on a price, up or down, without owning the coin. The ones here have no end date.',
  ],
  ['pnl|p&l|p and l', 'PnL', 'Profit and loss: what your trades made or lost.'],
  ['mark price', 'The mark price', 'The price your open trades are judged by. Profit, stops and liquidation follow it.'],
  [
    '(?:an? )?r|r multiple|risk ?/?(?:to )?reward(?: ratio)?|rr',
    'R',
    'One R is what you lose at your stop. A target of 2R makes twice that.',
  ],
  ['reduce only', 'Reduce only', 'An order that can make an open trade smaller, and never larger.'],
  ['post only|maker only', 'Post only', 'An order that only waits in the book. One that would trade at once isn’t sent.'],
];
const ASKED = TERMS.map(
  ([said, title, note]) =>
    [
      new RegExp(
        String.raw`^(?:(?:what|wtf)(?:['’]?s| is| are| does| do)(?: an?| the)?|explain(?: to me)?(?: what)?(?: an?| the)?|define(?: an?)?|how (?:does|do)(?: an?| the)?|(?:the )?meaning of(?: an?)?|tell me (?:about|what)(?: an?| the)?) (?:${said})(?: (?:mean|means|work|works|is|are|do|for|in trading|here))*$`,
      ),
      title,
      note,
    ] as const,
);
export function term(typed: string): { readonly title: string; readonly note: string } | null {
  const t = typed
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?!.]+$/, '');
  if (t.length > 60) return null;
  const hit = ASKED.find(([said]) => said.test(t));
  return hit ? { title: hit[1], note: hit[2] } : null;
}
