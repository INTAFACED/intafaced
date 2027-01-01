/**
 * "scale into eth 3 orders", "ladder btc $3000 from 60000 to 58000 stop 57000": several limit orders over a range of prices, as the order form's own ladder
 * takes them. What wasn't said is asked for, one thing at a time, and no amount, price or stop is ever filled in for somebody.
 */
import type { Dec, Draft, Market, MarketId, Said } from '../../plug';
import { amountOf } from '../../base/command/words.ts';
import { whichDollars } from '../../base/command/numbers.ts';
import { cmp } from '../../base/dec.ts';
import { div, dollarsOrCoins, max, min, mul, num, ONE, parse, suggest, text, toStep, type Look } from './seen';

const ORDERS = String.raw`(?:limit\s+)?(?:orders?|buys?|sells?|bids?|asks?|entries|steps?|parts?|rungs?|limits)`,
  N = String.raw`\$?\d[\d.,]*k?`;
const WORDS: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/**
 * The spread of a market and the scale of a chart are other things. Without a word for it, a number of orders and two prices say it too: "buy sol $600 in
 * 3 steps from 59 to 57". Not with "sell" or "my": that may be a trade they want to get out of.
 */
export const LADDER = new RegExp(
  String.raw`^(?:please\s+)?(?:(?:(?:long|short|buy|sell)\s+)?(?:ladder\b|(?:scale|layer)\s+in(?:to)?\b|(?:scale|layer|dca|average|spread)\b.*\d\s+${ORDERS}\b)|(?:long|short|buy)\b(?!.*\bmy\b)(?=.*\s(?:\d{1,2}|${Object.keys(WORDS).join('|')})\s+${ORDERS}\b)(?=.*\s(?:from|between)\s+${N}\s+(?:to|and|down to|up to)\s+${N}(?:\s|$)))`,
  'i',
);
const FILLER =
  /^(?:please|scale|ladder|layer|dca|average|spread|in|into|out|up|down|a|an|the|my|me|of|with|using|over|across|on|long|short|buy|sell|worth|usdc?|dollars?|bucks|and|for|it|at|orders?|limit)$/i;

/** Null: these are other words. */
export function ladderLine(
  look: Look,
  coin: (word: string) => readonly Market[],
  line: string,
  here: MarketId | null,
  /** The way of the trade that is open in it. */
  open: (market: MarketId) => 'long' | 'short' | null,
): Said | null {
  if (!LADDER.test(line.trim()) || /\bout\b/i.test(line)) return null;
  let left = ` ${line.trim()} `;
  const take = (re: RegExp): RegExpExecArray | null => {
    const hit = re.exec(left);
    if (hit) left = left.replace(hit[0], ' ');
    return hit;
  };
  const many = take(
      new RegExp(String.raw`\s(?:(?:in|with|using|over)\s+)?(\d{1,2}|${Object.keys(WORDS).join('|')})\s+${ORDERS}(?=\s)`, 'i'),
    ),
    stop = take(new RegExp(String.raw`\s(?:with\s+)?(?:a\s+)?(?:(no)\s+stop|(?:stop|sl)(?:\s+(?:at|loss))*\s+(${N}))(?=\s)`, 'i')),
    band =
      take(new RegExp(String.raw`\s(?:from|between)\s+(${N})\s+(?:to|and|down to|up to)\s+(${N})(?=\s)`, 'i')) ??
      take(new RegExp(String.raw`\s(${N})\s*(?:to|-|–)\s*(${N})(?=\s)`, 'i')),
    told = /\b(?:short|sell)\b/i.test(left) ? 'short' : /\b(?:long|buy)\b/i.test(left) ? 'long' : null,
    /** "Exactly 20" is the answer "coins" to "Dollars or coins?". */
    size = take(new RegExp(String.raw`\s(exactly\s+)?(${N})(\s*(?:usdc?|dollars?|bucks|worth))?(?=\s)`, 'i')),
    rest = left.split(/\s+/).filter((w) => w && !FILLER.test(w)),
    named = rest.flatMap((w) => coin(w.toLowerCase()).filter((m) => m.kind === 'perp')),
    m = rest.length ? named[0] : here ? look.market(here) : null;
  const typed = line.trim(),
    parts = rest.map((w) => ({ text: w, means: named.length ? named[0]!.base : null })),
    ask = (field: 'market' | 'size' | 'price' | 'stop', words: string, ...next: string[]): Said => ({
      draft: null,
      parts,
      problems: [{ field, words, weight: 'stops' }],
      next,
    });
  // A word that stands for nothing here may change what was meant, so nothing is made of the line.
  if (rest.length > 1 || (rest.length === 1 && !named.length)) return null;
  if (!m || m.kind !== 'perp') return ask('market', 'Which market?', ...(rest.length ? [] : [`${typed} btc`]));
  const mark = look.mark(m.id);
  if (mark === null) return ask('market', `No price for ${m.base} yet.`);
  // Who scales into something wants more of what is open, or to have it. A ladder can be meant either way, and that is never guessed.
  const side = told ?? open(m.id) ?? (/\b(?:into|in|dca|average)\b/i.test(typed.split(/\s+/).slice(0, 2).join(' ')) ? 'long' : null);
  if (!side) return ask('market', 'Buy or sell?', `buy ${typed}`, `sell ${typed}`);
  const near = (percent: bigint): string => num(toStep(m, mul(mark, div((100n + percent) * ONE, 100n * ONE)))).replace(/,/g, ''),
    way = side === 'long' ? -1n : 1n;
  if (!many) return ask('size', 'How many orders, from 2 to 10?', `${typed} 3 orders`);
  if (!size) return ask('size', 'How much in all of them together?', `${typed} $1000`);
  const [, coins, sum = '', dollars] = size,
    amount = amountOf(sum);
  if (!amount) return ask('size', 'One of these numbers can’t be read.');
  const which = coins ? null : whichDollars(sum);
  if (which) return ask('size', which);
  // A bare number can be either, and the one may be a thousand times the other.
  if (!coins && !dollars && !sum.startsWith('$')) {
    const all = typed.split(/\s+/),
      put = (to: string): string => all.map((w) => (w === sum ? to : w)).join(' ');
    return ask(
      'size',
      dollarsOrCoins([sum], parse(amount), m.base, mul(parse(amount), mark)),
      // The same number a second time in the line may be a price, so then nothing is put in its place.
      ...(all.filter((w) => w === sum).length === 1 ? [put(`$${sum}`), put(`exactly ${sum}`)] : []),
    );
  }
  if (!band) return ask('price', 'From which price to which?', `${typed} from ${near(way)} to ${near(way * 3n)}`);
  const [from, to] = [amountOf(band[1]!), amountOf(band[2]!)];
  if (!from || !to) return ask('price', 'One of these numbers can’t be read.');
  if (!stop) {
    // One stop stands behind all of them, so it is offered beyond the one that fills last.
    const last = (side === 'long' ? min : max)(parse(from), parse(to));
    return ask(
      'stop',
      'Where is the stop? Or say “no stop”.',
      `${typed} stop ${suggest(m, side === 'long' ? 1 : -1, last)}`,
      `${typed} no stop`,
    );
  }
  const count = Number(WORDS[many[1]!.toLowerCase()] ?? many[1]),
    ends = stop[1] ? ('none' as const) : amountOf(stop[2]!);
  if (count < 2 || count > 10) return ask('size', 'Choose from 2 to 10 orders.');
  if (!ends) return ask('price', 'One of these numbers can’t be read.');
  const at = (x: Dec): Dec => text(toStep(m, parse(x))),
    draft: Draft = {
      do: 'ladder',
      market: m.id,
      side,
      size: { in: coins ? 'base' : 'quote', amount },
      from: at(from),
      to: at(to),
      count,
      stop: ends === 'none' ? 'none' : at(ends),
      target: 'none',
    };
  if (cmp(draft.from, draft.to) === 0) return ask('price', 'The two prices are the same.');
  return { draft, parts, problems: [], next: [] };
}
