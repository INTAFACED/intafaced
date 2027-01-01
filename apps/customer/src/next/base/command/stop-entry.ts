/**
 * "Buy stop btc 52000 $1000 stop 2%", "buy btc above 52000": an entry that the exchange holds until the price breaks through, and that goes by itself
 * then. "If btc crosses 52000, buy $1000" can mean it too, and stands beside the order that asks first. What to do then is read by the same reader as
 * for that one, at the price it waits for, so both say the same size and the same stop.
 */
import type { Dec, Draft, Market } from '../../plug.ts';
import { noBetter } from '../cents.ts';
import { cmp, div, mul } from '../dec.ts';
import { size as coins, price } from '../format.ts';
import { label, type Shelf } from './markets.ts';
import { make } from './newer-lines.ts';
import { val, type Row, type Seen } from './rows.ts';
import { marketBy, STOP_ENTRY } from './typed.ts';
import { amountOf } from './words.ts';

type Open = Extract<Draft, { do: 'open' }>;
const NUM = String.raw`\$?\d[\d.,]*k?(?![\w%])(?!\s*(?:%|percent))`,
  ASKS = String.raw`^(?:(?:please|pls|i want to|i'd like to|can you|let's)\s+)*(?:(?:place|set|put|enter|open|add|make)\s+)?(?:an?\s+|my\s+)?`,
  KIND = String.raw`(?:stop|breakout)(?:[\s-]+(?:entry|order|limit|market))*(?![\s-]*loss)`,
  /** "Buy stop", "sell stop limit", "long breakout", "short stop entry". "Long stop 51000" is the stop of a long. */
  NAMED = [
    new RegExp(`${ASKS}(buy|sell)[\\s-]+${KIND}\\s+(.+)$`, 'i'),
    new RegExp(`${ASKS}(long|short)[\\s-]+(?:stop[\\s-]+entry|breakout(?:[\\s-]+entry)?)(?:[\\s-]+order)?\\s+(.+)$`, 'i'),
    new RegExp(`${ASKS}(?:stop|breakout)[\\s-]+(?:(?:entry|order)[\\s-]+)?(?:to\\s+)?(buy|sell|long|short)\\s+(.+)$`, 'i'),
  ],
  /** "Stop entry btc 52000": the side is the one the price lies on. */
  SIDELESS = new RegExp(`${ASKS}(?:stop[\\s-]+entry|breakout[\\s-]+entry)(?:[\\s-]+order)?\\s+(.+)$`, 'i'),
  /** "Buy $1000 btc above 52000 stop 2%", "short btc on a break below 48000". */
  THROUGH = new RegExp(
    `${ASKS}(buy|sell|long|short)\\s+(.*?)\\s*\\b(?:on\\s+(?:a|the)\\s+(?:break(?:out)?|move)\\s+)?(above|over|below|under)\\s+(${NUM})(?!\\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|weeks?|months?)\\b)(.*)$`,
    'i',
  ),
  /** Where the exits and the rest of the order begin. */
  REST =
    /\b(?:(?:with|and)\s+)*(?:(?:an?\s+)?(?:\d[\d.,]*\s?%\s+)?(?:stop(?:[- ]?loss)?|sl)|no stop|without|target|tp|take[- ]profit|\d{1,3}x|leverage|lev)\b/i,
  LIMIT = new RegExp(`[\\s,]*\\b(?:with\\s+)?(?:an?\\s+)?limit(?:\\s+(?:at|of|price))*\\s+(${NUM})`, 'i'),
  RISK = /\brisk(?:ing)?\s+\$?\d[\d.,]*k?\s?(?:%|percent)?/i,
  DOLLARS = /^(?:usdc?|dollars?|bucks)$/,
  FILLER = /^(?:at|@|of|for|the|a|an|in|on|worth|to|it|price|my|order|when|hits|reaches|by)$/;

interface Said {
  /** Null: it follows from where the price lies. */
  readonly side: 'long' | 'short' | null;
  readonly coin: string;
  readonly price: Dec | null;
  readonly size: string | null;
  readonly limit: Dec | null;
  /** Its stop, its target and the rest, as they were said. */
  readonly tail: string;
  /** "Above" can also be meant as the order that asks first. */
  readonly either: boolean;
}
const sideOf = (word: string): 'long' | 'short' => (/^(?:buy|long)$/i.test(word) ? 'long' : 'short');
const digits = (word: string): Dec | null => amountOf(word.replace(/^\$/, ''));

/** What stands between the kind of order and its exits: a coin, a price and how much. `said`: the price, when it stood there already. */
function told(side: Said['side'], head: string, tail: string, said: Dec | null, near: (coin: string, at: Dec) => boolean): Said | null {
  const limit = LIMIT.exec(`${head} ${tail}`),
    clean = (text: string): string => text.replace(LIMIT, ' ').replace(/\s+/g, ' ').trim(),
    risk = RISK.exec(clean(head)),
    words = clean(head)
      .replace(RISK, ' ')
      .replace(/,(?!\d)/g, ' ')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
    isNumber = (w: string | undefined): boolean => w !== undefined && /^\$?\d[\d.,]*k?$/.test(w) && digits(w) !== null,
    coin = words.filter((w) => !isNumber(w) && !DOLLARS.test(w) && !FILLER.test(w)).join(' ');
  let size: string | null = risk ? risk[0] : null,
    price = said;
  const loose: { n: Dec; beside: boolean }[] = [];
  for (const [i, w] of words.entries()) {
    if (!isNumber(w)) continue;
    const at = /^(?:at|@|hits|reaches)$/.test(words[i - 1] ?? ''),
      dollars = w.startsWith('$') || DOLLARS.test(words[i + 1] ?? '');
    if (at && price === null) price = digits(w);
    else if (dollars && size === null) size = `$${digits(w)}`;
    else loose.push({ n: digits(w)!, beside: !!words[i + 1] && !isNumber(words[i + 1]) && !FILLER.test(words[i + 1]!) });
  }
  if (price === null) {
    const like = loose.filter((one) => near(coin, one.n));
    if (like.length === 1) price = loose.splice(loose.indexOf(like[0]!), 1)[0]!.n;
  }
  const [last, more] = loose;
  // "0.1 btc" is so much of the coin, and a bare number dollars, as in "long btc 1000".
  const counts = size === null && last && !more && coin ? last : null;
  if (counts) size = counts.beside ? `${counts.n} ${coin}` : `$${counts.n}`;
  // A number nobody can place is never left out.
  else if (last) return null;
  return { side, coin, price, size, limit: limit ? digits(limit[1]!) : null, tail: clean(tail), either: said !== null };
}
function saidIn(text: string, near: (coin: string, at: Dec) => boolean): Said | null {
  const line = text.trim().replace(/[?!.;]+$/, ''),
    cut = (rest: string): [string, string] => {
      const at = REST.exec(rest)?.index ?? rest.length;
      return [rest.slice(0, at), rest.slice(at)];
    };
  for (const form of NAMED) {
    const x = form.exec(line);
    if (!x) continue;
    // "Buy stop btc above 52000" says it twice.
    const [head, tail] = cut(x[2]!.replace(/\b(?:above|over|below|under)\b/i, 'at'));
    return told(sideOf(x[1]!), head, tail, null, near);
  }
  const bare = SIDELESS.exec(line);
  if (bare) return told(null, ...cut(bare[1]!), null, near);
  const x = THROUGH.exec(line);
  if (!x || REST.test(x[2]!) || /\b(?:if|when|once|limit|whenever)\b/i.test(x[2]!)) return null;
  const long = sideOf(x[1]!) === 'long';
  // "Buy btc below 48000" is a limit order.
  if (/^(?:above|over)$/i.test(x[3]!) !== long) return null;
  const [more, tail] = cut(x[5]!);
  return told(long ? 'long' : 'short', `${x[2]} ${more}`, tail, digits(x[4]!), near);
}

const offered = (s: Seen): boolean => val(s.plug.stopEntries?.read() ?? { is: 'unknown', why: '' }) === true;
const marked = (s: Seen, m: Market): Dec | null => val(s.plug.quote(m.id).read())?.mark ?? null;
/** The market of futures it is for: a coin itself waits for no breakout. */
function future(s: Seen, names: Shelf, coin: string): Market | null {
  const m = coin ? marketBy(s, names, coin) : s.here ? (names.by.get(s.here) ?? null) : null;
  return !m || m.kind === 'perp' ? m : ([...names.by.values()].find((one) => one.kind === 'perp' && one.base === m.base) ?? null);
}
const GOES = 'The exchange holds it and it goes by itself, also with the app closed.';

/** The row of one that is complete, out of the sentence with "if". Null: that one isn't an entry through a price. */
export function stopEntryIn(s: Seen, names: Shelf, line: string, limit: Dec | null = null): Row | null {
  const w = s.plug.waits?.look(line, s.here),
    d = w?.ask?.draft;
  if (!w || !d || !offered(s) || d.do !== 'open' || d.market !== w.market || w.when?.is !== 'touch' || d.spread || w.ask?.away) return null;
  if ((w.when.way === 'up') !== (d.side === 'long')) return null;
  const m = names.by.get(d.market);
  if (!m || m.kind !== 'perp') return null;
  const at = w.when.price,
    draft: Open = { ...d, when: at, ...(limit ? { kind: 'limit' as const, price: limit } : {}) },
    preview = s.plug.preview(draft),
    stops = preview.problems.filter((x) => x.weight === 'stops' && !x.reading),
    // What they can allow on the spot is asked in the review, as with every other order.
    allow = stops.find((x) => x.next)?.words,
    problem = stops.find((x) => !x.next)?.words ?? null,
    shown = (x: Dec): string => price(x, m.priceStep(x)),
    cost = preview.ownIfStop ?? preview.ifStop,
    exits = [
      preview.size ? `${coins(preview.size, m.sizeStep)} ${m.base}` : null,
      draft.kind === 'limit' && draft.price ? `limit ${shown(draft.price)}` : null,
      draft.stop === 'none' ? 'no stop' : `stop ${shown(draft.stop)}${cost ? ` (${price(noBetter(cost), '0.01')} USDC)` : ''}`,
      draft.target === 'none' ? null : `target ${shown(draft.target)}`,
    ].filter(Boolean);
  return make(
    STOP_ENTRY,
    `Stop entry: ${d.side === 'long' ? 'buy' : 'sell'} ${label(m, names.by)} ${d.side === 'long' ? 'above' : 'below'} ${shown(at)}`,
    `${exits.join(' · ')}. ${allow ?? GOES}`,
    problem,
    `${d.market}|${d.side}|${at}|${draft.price ?? ''}`,
    { of: [d.market], acts: problem ? [] : [{ id: 'review', title: 'Review', do: { to: 'review', draft } }] },
  );
}

/** The sentence with "if" that says the same, for the reader of an order that waits. */
const asIf = (said: Said, coin: string, side: 'long' | 'short', at: Dec): string =>
  `if ${coin} ${side === 'long' ? 'rises above' : 'falls below'} ${at}, ${side === 'long' ? 'buy' : 'short'} ${said.size}${said.tail ? ` ${said.tail}` : ''}`;
interface Meant {
  readonly said: Said;
  readonly market: Market;
  readonly side: 'long' | 'short';
}
function meant(s: Seen, names: Shelf, text: string): { said: Said; market: Market | null; side: 'long' | 'short' | null } | null {
  const near = (coin: string, at: Dec): boolean => {
      const m = future(s, names, coin),
        mark = m && marked(s, m),
        ratio = mark ? div(at, mark, 'half-up') : null;
      return ratio !== null && cmp(ratio, '0.4') > 0 && cmp(ratio, '2.5') < 0;
    },
    said = saidIn(text, near);
  if (!said) return null;
  const market = future(s, names, said.coin),
    mark = market && marked(s, market),
    side = said.side ?? (mark && said.price ? (cmp(said.price, mark) > 0 ? 'long' : 'short') : null);
  // Against an open trade "sell stop btc 48000" is the stop of that trade.
  const held = market && val(s.plug.positions.read())?.find((p) => p.market === market.id);
  return held && side && held.side !== side ? null : { said, market, side };
}
const whole = (x: ReturnType<typeof meant>): x is Meant => !!x?.market && !!x.side;
const coinWord = (names: Shelf, m: Market): string => {
  for (const o of names.by.values()) if (o !== m && o.base === m.base && o.kind === 'perp') return m.id;
  return m.base.toLowerCase();
};

/** "Buy stop btc 52000 $1000 stop 2%": the order that goes by itself. Whatever is missing is asked, and nothing is filled in. */
export function stopEntryLine(s: Seen, names: Shelf, text: string): Row | null {
  const x = meant(s, names, text);
  if (!x) return null;
  const off = (words: string, next: readonly string[] = [], title = 'Stop entry'): Row =>
    make(STOP_ENTRY, title, '', words, words, { next });
  const { said } = x;
  if (!x.market) return off(said.coin ? `I don’t know “${said.coin}”.` : 'Which market?');
  const coin = coinWord(names, x.market),
    { market } = x,
    title = `Stop entry in ${label(market, names.by)}`,
    mark = marked(s, market),
    shown = (p: Dec): string => price(p, market.priceStep(p));
  if (!offered(s)) return off('The exchange can’t hold a stop entry here. Use a limit order.', [], title);
  if (!mark) return off(`No price for ${market.base} yet.`, [], title);
  if (!said.price || !whole(x)) {
    const verb = said.side === 'short' ? 'sell' : 'buy',
      at = market.priceStep(mark) && mul(mark, said.side === 'short' ? '0.99' : '1.01', 'half-up').split('.')[0]!;
    return off('At which price?', [`${verb} stop ${coin} ${at} ${said.size ?? '$500'} ${said.tail || 'stop 2%'}`], title);
  }
  const { side } = x,
    verb = side === 'long' ? 'buy' : 'sell',
    passed = side === 'long' ? cmp(said.price, mark) <= 0 : cmp(said.price, mark) >= 0;
  if (passed)
    return off(
      `${market.base} is at ${shown(mark)}, already ${side === 'long' ? 'above' : 'below'} ${shown(said.price)}. To ${side === 'long' ? 'buy lower' : 'sell higher'}, use a limit order.`,
      [`${side === 'long' ? 'long' : 'short'} ${coin} limit ${said.price} ${said.size ?? '$500'} ${said.tail || 'stop 2%'}`],
      title,
    );
  if (!said.size)
    return off(
      'How much?',
      ['$100', '$500', '$1000'].map(
        (n) =>
          `${said.either ? `${verb} ${coin} ${side === 'long' ? 'above' : 'below'}` : `${verb} stop ${coin}`} ${said.price} ${n} ${said.tail || 'stop 2%'}`,
      ),
      title,
    );
  const line = asIf(said, coin, side, said.price),
    row = stopEntryIn(s, names, line, said.limit);
  if (row) return row;
  const w = s.plug.waits?.look(line, s.here);
  return off(w?.problem ?? 'I can’t read all of this order.', [], title);
}

/** "Buy btc above 52000" as the order that asks first. Null: it was said too plainly to mean that one. */
export function asksFirst(s: Seen, names: Shelf, text: string): string | null {
  const x = meant(s, names, text);
  return whole(x) && x.said.either && x.said.size && x.said.price && !x.said.limit
    ? asIf(x.said, coinWord(names, x.market), x.side, x.said.price)
    : null;
}
