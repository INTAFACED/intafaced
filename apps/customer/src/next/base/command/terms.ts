/** What a trading word means: one list for Home, the phone and the desk. */
type Word = readonly [asked: string, within: RegExp | null, title: string, note: string];
const WORDS: readonly Word[] = [
  [
    'cross(?: margin)?',
    /\bcross margin\b/,
    'Cross margin',
    'Positions share collateral. Losses on one can put other cross positions at risk.',
  ],
  ['isolated(?: margin)?', /\bisolated margin\b/, 'Isolated margin', 'Only the margin assigned to this position backs it.'],
  ['margin', /\bmargin\b/, 'Margin', 'Collateral held against a leveraged position.'],
  [
    'leverage',
    /\bleverage\b/,
    'Leverage',
    'Position value divided by initial margin. At 5×, $100 of initial margin backs a $500 position.',
  ],
  [
    'stop entr(?:y|ies)|entry stops?',
    /\bstop entry\b/,
    'Stop entry',
    'An entry order triggered when the price reaches a set level. The fill price can differ.',
  ],
  [
    'open orders?|waiting orders?',
    null,
    'Open orders',
    'Orders that can still fill. A partially filled order can remain open for the rest.',
  ],
  [
    'partially filled|partial fills?',
    null,
    'Partially filled',
    'Only part of the order filled. Check Open orders to see if the rest is still active.',
  ],
  ['filled|fills?', null, 'Fill', 'A trade executed against your order. One order can fill at several prices.'],
  ['entry(?: price)?', null, 'Entry price', 'The average price at which you opened the position.'],
  ['(?:position )?size', null, 'Position size', 'The quantity you hold. Position value is size multiplied by price.'],
  ['trading fees?|fees?', null, 'Trading fees', 'The exchange charges a fee on each fill. The rate can differ for makers and takers.'],
  [
    '(?:realized|realised|unrealized|unrealised|open|net) (?:pnl|p&l|profit and loss)|pnl|p&l|p and l|profit and loss',
    /\b(pnl|p&l)\b/,
    'PnL',
    'Profit or loss. Unrealized PnL changes with the mark price and is before fees and funding. Realized PnL comes from the portion you closed.',
  ],
  [
    'funding(?: rates?| fees?)?',
    /\bfunding\b/,
    'Funding',
    'Funding is a periodic payment between longs and shorts. When the rate is positive, longs pay shorts. When it’s negative, shorts pay longs.',
  ],
  [
    'liquidation(?: price)?|being liquidated|getting liquidated',
    /\bliquidat/,
    'Liquidation',
    'The exchange can close your position if your margin falls below the required minimum. A stop loss may not fill in time.',
  ],
  [
    'stop(?:s|[- ]?loss(?:es)?)?|sl|stop orders?|auto[- ]?(?:sell|close)s?',
    /\b(stop(s|[- ]?loss)?|auto[- ]?(?:sell|close)s?)\b/,
    'Stop loss',
    'An order to exit when the trigger price is reached. It sells a long or buys back a short. It may fill at a worse price or fail to fill.',
  ],
  [
    'targets?|take[- ]?profits?|tp',
    /\b(target|take ?profit)s?\b/,
    'Take profit',
    'A take profit triggers an exit at your trigger price. The order may fill at a different price or only partly.',
  ],
  [
    'limit(?: orders?)?',
    /\blimit( order)?s?\b/,
    'Limit order',
    'A buy fills at your limit or lower. A sell fills at your limit or higher. A fill isn’t guaranteed.',
  ],
  [
    'market orders?',
    /\bmarket orders?\b/,
    'Market order',
    'Trades immediately against available orders. The price can change and the order may only partly fill.',
  ],
  ['slippage', /\bslippage\b/, 'Slippage', 'The difference between the expected price and the actual fill price.'],
  ['(?:bid[- ]ask )?spread', /\bspread\b/, 'Bid-ask spread', 'The difference between the highest bid and the lowest ask.'],
  [
    'short|shorting|short (?:trade|position)|go(?:ing)? short',
    /\b(short|shorting)\b/,
    'Short',
    'A short gains when the price falls and loses when it rises.',
  ],
  [
    'long|longing|long (?:trade|position)|go(?:ing)? long',
    /\blong\b/,
    'Long',
    'A long gains when the price rises and loses when it falls.',
  ],
  [
    'perps?|perpetuals?|(?:perpetual )?futures?(?: contracts?)?',
    /\b(perp|perps|perpetuals?|futures?)\b/,
    'Perps',
    'Futures without an expiry date. You can go long or short. Funding applies while the position is open.',
  ],
  [
    'spot(?: trading)?',
    /\bspot\b/,
    'Spot',
    'Buying the coin itself. It is yours, without leverage. It can have a stop loss and a take profit too.',
  ],
  ['open interest|oi', null, 'Open interest', 'The total size of outstanding contracts, counting each long and short pair once.'],
  ['mark price', null, 'Mark price', 'The reference price used for unrealized PnL and liquidation. It can differ from the last trade.'],
  [
    '(?:an? )?r|r multiple|risk ?/?(?:to )?reward(?: ratio)?|rr',
    null,
    'R',
    '1R is the initial risk you planned for a trade. A 2R profit is twice that amount.',
  ],
  ['reduce[- ]only', null, 'Reduce only', 'This order can reduce or close a position. It can’t increase it or reverse its direction.'],
  [
    'post[- ]only|maker[- ]only',
    null,
    'Post only',
    'The order must rest on the book. The exchange rejects it if it would fill immediately.',
  ],
];
const ASKED = WORDS.map(
  ([said, , title, note]) =>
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
/** The same for words around it: "explain to me how shorting works here". */
export function wordIn(t: string): { readonly title: string; readonly note: string } | null {
  const hit = WORDS.find(([, within]) => within?.test(t));
  return term(t) ?? (hit ? { title: hit[2], note: hit[3] } : null);
}
