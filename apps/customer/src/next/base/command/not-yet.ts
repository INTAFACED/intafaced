/**
 * What traders ask for and INTAFACED doesn't have. It is said plainly, with what there is instead. When one of these is built its line goes, and the words
 * lead to the thing itself. `lines`: whole lines to go on with. `like`: words that find what is nearest.
 */
export interface NotYet {
  /** Under it stands what is nearest. */
  readonly title: string;
  readonly lines: readonly string[];
  readonly like: string;
  /** An order that would go out in pieces: there is one for that where `over-time.ts` can make it. */
  readonly pieces?: boolean;
}
const ALL: readonly (readonly [RegExp, string, readonly string[], string])[] = [
  [/\b(?:vwap order|iceberg|hidden order|algo order)\b/, 'No hidden order here', ['scale into {coin} 3 orders'], 'depth trade flow'],
  [
    /^(?!(?:charts?|desk|more|orders?|stops?|alerts?|layout|pay|card|size|sort|column|view) )(?:(?:buy|sell|trade|open|\w{2,6}) )?(?:(?:call|put) )?options?$|\b(?:straddle|strangle|covered calls?)\b/,
    'No options here',
    ['long {coin} '],
    'markets technicals',
  ],
  [
    /\b(?:news|headlines|cpi|fomc)\b|\b(?:fed|ecb) (?:meeting|decision|minutes|speech)|\b(?:rate|interest rate) (?:decision|cut|hike)s?\b/,
    'No news here yet',
    [],
    'markets pulse technicals alert',
  ],
  [
    /^(?:please )?(?:remind|wake|ping|tell) me(?: to .{2,40})? (?:at \d{1,2}(?::\d\d)? ?(?:am|pm|o['’]?clock)?|in (?:an?|half an|\d+) (?:hours?|minutes?|mins?|h|m))(?: (?:to|that) .+)?$|^(?:set (?:an? )?)?(?:timers?|reminders?)$/,
    'No reminder at a time yet. An alert follows the price',
    ['alert {coin} '],
    'alert',
  ],
  [
    /^(?:(?:place |make |use )?(?:an? )?(?:oco|bracket|one cancels (?:the )?other)(?: orders?)?)(?: (?:on|for|in))?(?: \w+)?$/,
    'Every trade here can have a stop loss and a take profit. When one fills, the other is canceled',
    ['long {coin} risk $100 stop 2% target 4%'],
    'order',
  ],
  [
    /\bnew(?:est|ly)? (?:listings?|listed|coins?|tokens?|markets?)\b|\bjust listed\b/,
    'No list of new coins yet',
    [],
    'scanner scan movers',
  ],
  [
    /^(?:show (?:me )?)?(?:the |all |recent |big |latest |live |today's )*(?:\w{2,6} )?(?:liquidations|liquidation feed)(?: (?:today|now|feed|on \w+))?$/,
    'What others were liquidated for isn’t shown yet',
    [],
    'trades flow blocks',
  ],
  [
    /\b(?:dominance|btc\.?d|fear (?:and|&) greed|altcoin season|total market cap)\b/,
    'No figure of the whole market here yet',
    [],
    'performance scanner',
  ],
  [
    /^(?:show (?:me )?)?(?:the )?(?:support|resistance)(?: (?:and|&|\/) (?:support|resistance)(?: (?:levels?|lines?|zones?))?| (?:levels?|lines?|zones?))(?: (?:(?:on|of|for|in) )?\w+)?$|^\w+ (?:support|resistance) (?:levels?|lines?|zones?)$/,
    'No levels are drawn for you yet. You can draw them',
    [],
    'draw indicators',
  ],
  [
    /^(?:turn on |switch to |use |change to )?(?:the )?(?:(?:light|day|white|dark|night) (?:mode|theme|version)|themes?)$/,
    'There is one look here, and it is dark',
    [],
    'zoom',
  ],
  [
    /^(?:how (?:do|can) i )?(?:copy|sync|move|take|send|transfer|get|use) (?:my )?(?:layouts?|desks?|set-?up|workspaces?|settings|charts?) (?:to|on|onto|with) (?:my |the |an?)?\s?(?:other|second|new|another|different)? ?(?:computers?|pc|laptop|mac(?:book)?|device|machine|browser|phone)$/,
    'Sign in there, and your desks come along by themselves',
    [],
    'desks layout',
  ],
  [/\bheat ?map\b|\bliquidation map\b/, 'No heat map here', [], 'volume by price depth'],
];
/** An order that goes out in pieces exists on our own exchange alone (`over-time.ts`). Elsewhere this is said. */
export const NOT_OVER_TIME: NotYet = {
  title: 'No order that works by itself over time here',
  lines: ['scale into {coin} 3 orders'],
  like: 'depth trade flow',
};
export function notYet(text: string): NotYet | null {
  const t = text.trim().toLowerCase();
  if (t.length < 4) return null;
  const hit = ALL.find(([re]) => re.test(t));
  return hit ? { title: hit[1], lines: hit[2], like: hit[3], ...(hit[2].some((l) => l.startsWith('scale ')) && { pieces: true }) } : null;
}
