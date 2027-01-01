/**
 * "Buy $250000 btc over 30 minutes", "long btc $5000 twap 1h": one new trade that goes out in pieces. The reader of trades reads what is bought, and this
 * how long it takes. What such an order can't carry is said, and it never goes out at once in place of it.
 */
import type { Said, SpreadTerms } from '../../plug.ts';
import { sign } from '../dec.ts';
import { NOT_OVER_TIME, notYet, type NotYet } from './not-yet.ts';
import { asTheirs, isSale, ownCoin, ownSale, plainSale } from './own-sale.ts';
import { marketsOf, val, type Seen } from './rows.ts';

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
    /^(?:(?:please|pls|i want to|i'd like to|can you|let's|go) )*(?:buy|long|short|sell|dump|offload|unload|open|spread|split|work|twap|get|put|enter|close|exit|liquidate|cash out)\b/,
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
      .replace(/^(?:(?:spread|split|work) (?:my (?!\S+ sale\b)|an? |the )?)/, '')
      .replace(/\s+/g, ' ')
      .trim();
  return { stem, minutes, said: said.trim() };
}

/** Whether such an order can be made here: where the exchange takes a stop with each piece, and not in the past or on somebody else's account. */
export const spreads = ({ plug }: Pick<Seen, 'plug'>): boolean =>
  !!plug.spreads && plug.replayAt === undefined && !plug.borrowed;

const coinIn = ({ plug }: Pick<Seen, 'plug'>): ((word: string) => boolean) => {
  const { calls, said } = marketsOf(plug);
  return (w) => !!(calls.get(w) ?? said.get(w))?.length;
};
/** "Sell my eth over an hour". What somebody has is sold at once. Null: it is no sale of theirs, or a coin they hold none of. */
function saleOverTime(s: Seen, line: string, { stem }: OverTime): Said | null {
  const isCoin = coinIn(s),
    /** "Spread my btc over an hour" can only be a sale. */ sale = isSale(stem)
      ? plainSale(stem)
      : !/\b(?:buy|long|short|get|close|exit|liquidate|cash)\b/.test(stem) && ownCoin(line, isCoin)
        ? `sell my ${stem}`
        : null;
  if (!sale) return null;
  const word = ownCoin(sale, isCoin) ?? sale.split(' ').find((w) => isCoin(w)),
    { calls, said } = marketsOf(s.plug),
    base = word && (calls.get(word) ?? said.get(word))?.[0]?.base,
    coins = val(s.plug.holdings.read()),
    owns = !!base && !!coins?.some((h) => h.asset === base && sign(h.amount) > 0),
    theirs = !!ownCoin(sale, isCoin) || /\b(?:my|our|all|everything|half|rest|third|quarter|whole|coins?)\b/.test(sale),
    no = (words: string, next: string): Said => ({
      draft: null,
      parts: [],
      problems: [{ field: 'size', words, weight: 'stops' }],
      next: [next],
    });
  // The line that is offered says whose coin it is, so that it can't be read as a short.
  if (theirs || owns) return no('Your own coin is sold at once, not over time.', theirs || !word ? sale : asTheirs(sale, word));
  if (!coins) return no('Your coins can’t be read right now.', sale);
  const long = base && val(s.plug.positions.read())?.some((p) => p.side === 'long' && marketsOf(s.plug).by.get(p.market)?.base === base);
  return long ? no('You hold a long there, and this would close it. A close goes at once.', asTheirs(sale, word!)) : null;
}

/** What isn't here. An order over time is one of these things only where it can't be made. */
export const lacking = (s: Pick<Seen, 'plug'>, text: string): NotYet | null => {
  // What such a sale is told is said where it is read, and none of these lines is a sale.
  if (overTime(text) && ownSale(text, coinIn(s))) return null;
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
  const over = overTime(line),
    sale = over && saleOverTime(s, line, over);
  if (sale) return sale;
  if (!over || !spreads(s)) return null;
  const { stem, minutes } = over,
    no = (words: string, next: readonly string[] = []): Said => ({
      draft: null,
      parts: [],
      problems: [{ field: 'size', words, weight: 'stops' }],
      next: [...next],
    }),
    after = (n: number): string => `${stem} over ${n} minutes`;
  if (/^(?:(?:please|pls|i want to|i'd like to|can you|let's|go) )*(?:close|exit|liquidate|cash out|get out)\b/.test(stem))
    return no('Only a new trade can go out over time. A close goes at once.', [stem]);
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
    base = read(side),
    d = base.draft;
  // Where it ends and how much it is are asked, and never filled in. A size by its risk can't go out in pieces.
  if (!d)
    return {
      ...base,
      problems: base.problems.map((p) => ({ ...p, words: p.words.replace(/ For example “risk 100”\.$/, '') })),
      next: base.next.filter((n) => !/\brisk\b/.test(n)).map((n) => `${n} over ${minutes} minutes`),
    };
  if (d.do !== 'open' || d.kind !== 'market' || d.size.in === 'risk')
    return no('Only a new trade at the market, of a size you say, can go out over time.', [stem]);
  // What was said and isn't in the trade is never left out in silence.
  if (d.target !== 'none' || d.trail || d.targets?.length || (d.stop === 'none') !== /\b(?:no|without(?: an?)?) stop/.test(stem))
    return no('A trade that goes out over time carries a stop, and no other price yet.', [stem]);
  if (!held) return no('Your trades can’t be read right now.');
  const against = held.find((p) => p.market === d.market && p.side !== d.side);
  if (against) return no(`You hold a ${against.side} there, and this would close it. A close goes at once.`, [stem]);
  const { price: _price, ...open } = d,
    spread: SpreadTerms = { minutes, vary: false };
  return { ...base, draft: { ...open, cover: 'no', spread }, next: [] };
}
