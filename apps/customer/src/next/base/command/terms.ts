/** What a trading word means: one list for Home, the phone and the desk. */
type Word = readonly [asked: string, within: RegExp | null, title: string, note: string];
const WORDS: readonly Word[] = [
  [
    'leverage|margin|(?:cross|isolated)(?: margin)?',
    /\b(leverage|margin|cross|isolated)\b/,
    'Leverage',
    'You trade with more than you put in. At 5 times, a price that moves 1% moves what you put in by 5%, up or down. What you put in is called margin.',
  ],
  [
    'funding(?: rates?| fees?)?',
    /\bfunding\b/,
    'Funding',
    'Longs and shorts pay each other a little every hour, so that this market stays near the real price. When most are long, longs pay shorts, and the other way round.',
  ],
  [
    'liquidation(?: price)?|being liquidated|getting liquidated',
    /\bliquidat/,
    'Liquidation',
    'If a trade loses so much that your money no longer covers it, the exchange closes it by force. An auto-sell or auto-close that comes earlier keeps that from happening.',
  ],
  [
    'stop(?:s|[- ]?loss(?:es)?)?|sl|stop orders?',
    /\b(stop(s|[- ]?loss)?|auto[- ]?(?:sell|close)s?)\b/,
    'Auto-sell / auto-close (stop loss)',
    'It ends your trade by itself when the price gets there, so that a loss stays small (auto-sell on a long or coin, auto-close on a short). In a fast market the price you get can be a little worse.',
  ],
  [
    'targets?|take[- ]?profits?|tp',
    /\b(target|take ?profit)s?\b/,
    'A target',
    'It ends your trade by itself when the price gets there, and you keep what it made.',
  ],
  [
    'limit(?: orders?)?',
    /\blimit( order)?s?\b/,
    'A limit order',
    'It waits until the price is as good as you said, or better. It may never be filled.',
  ],
  ['market orders?', /\bmarket orders?\b/, 'A market order', 'It buys or sells at once, at the best price there is now.'],
  [
    'slippage',
    /\bslippage\b/,
    'Slippage',
    'The difference between the price you saw and the price you got, because it moved while your order went out.',
  ],
  [
    '(?:bid[- ]ask )?spread',
    /\bspread\b/,
    'The spread',
    'The gap between the best buyer and the best seller. You pay about half of it each time.',
  ],
  [
    'short|shorting|short (?:trade|position)|go(?:ing)? short',
    /\b(short|shorting)\b/,
    'A short',
    'It earns when the price falls and loses when it rises. You don’t need to own the coin.',
  ],
  [
    'long|longing|long (?:trade|position)|go(?:ing)? long',
    /\blong\b/,
    'A long',
    'It earns when the price rises and loses when it falls. You own the trade, not the coin.',
  ],
  [
    'pnl|p&l|p and l',
    /\b(pnl|p&l)\b/,
    'Profit and loss',
    'What a trade makes or loses. Open means it can still change, closed means it is booked.',
  ],
  [
    'perps?|perpetuals?|(?:perpetual )?futures?(?: contracts?)?',
    /\b(perp|perps|perpetuals?|futures?)\b/,
    'Perps',
    'Trades on a price that never run out. You own the trade, not the coin, and you can go long or short.',
  ],
  [
    'spot(?: trading)?',
    /\bspot\b/,
    'Spot',
    'Buying the coin itself. It is yours, without leverage. It can have an auto-sell and a target too.',
  ],
  ['open interest|oi', null, 'Open interest', 'All the futures trades that are open in a market, added up.'],
  ['mark price', null, 'The mark price', 'The price your open trades are judged by. Profit, stops and liquidation follow it.'],
  [
    '(?:an? )?r|r multiple|risk ?/?(?:to )?reward(?: ratio)?|rr',
    null,
    'R',
    'One R is what you lose at your stop. A target of 2R makes twice that.',
  ],
  ['reduce only', null, 'Reduce only', 'An order that can make an open trade smaller, and never larger.'],
  ['post only|maker only', null, 'Post only', 'An order that only waits in the book. One that would trade at once isn’t sent.'],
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
