/**
 * "Buy $250000 btc over 30 minutes", "long btc $5000 twap 1h": one new trade that goes out in pieces. The reader of trades reads what is bought, and this
 * how long it takes. What such an order can't carry is said, and it never goes out at once in place of it.
 */
import type { Said, SpreadTerms } from '../../plug.ts';
import { sign } from '../dec.ts';
import { NOT_OVER_TIME, notYet, type NotYet } from './not-yet.ts';
import { val, type Seen } from './rows.ts';

const UNIT = '(m|mins?|minutes?|h|hrs?|hours?)',
  FOR = String.raw`(?:(\d{1,3}) ?-?${UNIT}|(half an hour|an? hour|(?:one|an) and a half hours?))`,
  OVER = new RegExp(
    String.raw`\b(?:(?:spread|split|work)(?: (?:it|this|out))? )?(?:over|across|during)(?: (?:the )?(?:next|coming))?(?: a)? ${FOR}(?![\w%])`,
  ),
  TWAP = new RegExp(
    String.raw`\b(?:as )?(?:(?:an?|with|using|by) )*(?:twap|time[- ]weighted)(?: (?:order|for|over|in|of|across))*(?: ${FOR})?(?![\w%])`,
  ),
  /** "A 30m twap": the time can stand in front of the word. */ AHEAD = new RegExp(
    String.raw`(?<![\w$.,])(${FOR}) (?:twap|time[- ]weighted)(?![\w%])`,
  ),
  /** Its size and its coin are said, so it is an order and no question. */ ORDER =
    /^(?:(?:please|pls|i want to|i'd like to|can you|let's|go) )*(?:buy|long|short|sell|open|spread|split|work|twap|get|put|enter|close|exit)\b/,
  /** Where it ends, which such an order can carry: one price, or how far from the price. */ STOP =
    /\b(?:stop(?:[- ]?loss)?|sl)(?: (?:loss|at|of|is|to|on))*(?: \$?\d[\d.,]*k?(?: ?(?:%|percent))?)?/,
  CARRIES = /\b(?:target|tp|take ?profit|trail\w*|limit|if|when|once|get me out)\b|@|\bat \$?\d/;

export interface OverTime {
  /** The same without how long it takes. */
  readonly stem: string;
  /** Null: it isn't said. */
  readonly minutes: number | null;
  /** "over 30 minutes", as it was typed. */
  readonly said: string;
}
export function overTime(typed: string): OverTime | null {
  const plain = typed
      .trim()
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/\s+/g, ' ')
      .replace(/[.!]+$/, ''),
    // Two times in one line stay as they were typed, and the reader of trades refuses them.
    text = OVER.test(plain) ? plain : plain.replace(AHEAD, 'twap $1').replace(/^an? (?=twap\b)/, '');
  if (!ORDER.test(text)) return null;
  const hit = [OVER, TWAP].map((re) => re.exec(text)).find((x) => x !== null);
  if (!hit) return null;
  const [said, n, unit, words] = hit,
    minutes = words
      ? words.startsWith('half')
        ? 30
        : /half/.test(words)
          ? 90
          : 60
      : n
        ? Number(n) * (unit!.startsWith('h') ? 60 : 1)
        : null,
    // Both can be said: "twap over 30 minutes" is one time, and what is left of the other word goes with it.
    stem = text
      .replace(said, ' ')
      .replace(TWAP, ' ')
      .replace(/^(?:(?:spread|split|work) (?:my |an? |the )?)/, '')
      .replace(/\s+/g, ' ')
      .trim();
  return { stem, minutes, said: said.trim() };
}

/** Whether such an order can be made here: on our own exchange, and not in the past or on somebody else's account. */
export const spreads = ({ plug }: Pick<Seen, 'plug'>): boolean =>
  !!plug.spreads && plug.mode === 'practice' && plug.replayAt === undefined && !plug.borrowed;

/** What isn't here. An order over time is one of these things only where it can't be made. */
export const lacking = (s: Pick<Seen, 'plug'>, text: string): NotYet | null => {
  const missing = notYet(text);
  if (missing?.pieces && spreads(s))
    return {
      ...missing,
      title: `${missing.title}. One can go out over time, or in steps`,
      lines: ['long {coin} over 30 minutes', ...missing.lines],
    };
  return missing ?? (!spreads(s) && overTime(text) ? NOT_OVER_TIME : null);
};

/** Null: it isn't one, or it can't be made here. Then what is said of such orders elsewhere goes on. */
export function readOverTime(s: Seen, line: string, read: (line: string) => Said): Said | null {
  const over = spreads(s) ? overTime(line) : null;
  if (!over) return null;
  const { stem, minutes } = over,
    no = (words: string, next: readonly string[] = []): Said => ({
      draft: null,
      parts: [],
      problems: [{ field: 'size', words, weight: 'stops' }],
      next: [...next],
    }),
    after = (n: number): string => `${stem} over ${n} minutes`;
  if (/^(?:close|exit)\b/.test(stem)) return no('Only a new trade can go out over time. A close goes at once.', [stem]);
  const ends = STOP.test(stem);
  if (CARRIES.test(stem.replace(STOP, ' '))) return no('A trade that goes out over time carries a stop, and no other price yet.', [stem]);
  if (!/\b(?:buy|long|short|sell|get)\b/.test(stem))
    return no(
      'Long or short?',
      ['long', 'short'].map((side) => `${side} ${stem} over ${minutes ?? 30} minutes`.replace(/\s+/g, ' ')),
    );
  if (minutes === null) return no('Over how long?', [15, 30, 60].map(after));
  if (minutes < 5 || minutes > 180) return no('It can take from 5 minutes to 3 hours.', [after(5), after(180)]);
  // It is a trade in the price, also where "buy" stands for owning the coin.
  const side = stem.replace(
      /^((?:(?:please|pls|i want to|i'd like to|can you|let's|go) )*)(?:buy|get|sell)\b/,
      (_, polite: string) => `${polite}${/\bsell\b/.test(stem) ? 'short' : 'long'}`,
    ),
    held = val(s.plug.positions.read()),
    base = read(ends ? side : `${side} no stop`),
    d = base.draft,
    back = (n: string): string => `${n.replace(/ no stop$/, '')} over ${minutes} minutes`;
  if (!d) return { ...base, next: base.next.map(back) };
  if (d.do !== 'open' || d.kind !== 'market' || d.size.in === 'risk')
    return no('Only a new trade at the market, of a size you say, can go out over time.', [stem]);
  // "Sell $500 of my eth": the coin they own, which is no short on top of it.
  if (/\bsell\b/.test(stem)) {
    const coins = val(s.plug.holdings.read()),
      base = [...(val(s.plug.markets.read()) ?? [])].find((m) => m.id === d.market)?.base;
    if (/\b(?:my|coins?)\b/.test(stem) || !coins || !base || coins.some((h) => h.asset === base && sign(h.amount) > 0))
      return no(coins ? 'Your own coin is sold at once, not over time.' : 'Your coins can’t be read right now.', [stem]);
  }
  // What was said and isn't in the trade is never left out in silence.
  if (d.target !== 'none' || d.trail || d.targets?.length || (d.stop === 'none') === (ends && !/\bno stop/.test(stem)))
    return no('A trade that goes out over time carries a stop, and no other price yet.', [stem]);
  if (!held) return no('Your trades can’t be read right now.');
  const against = held.find((p) => p.market === d.market && p.side !== d.side);
  if (against) return no(`You hold a ${against.side} there, and this would close it. A close goes at once.`, [stem]);
  const { price: _price, ...open } = d,
    spread: SpreadTerms = { minutes, vary: false };
  return { ...base, draft: { ...open, cover: 'no', spread }, next: [] };
}
