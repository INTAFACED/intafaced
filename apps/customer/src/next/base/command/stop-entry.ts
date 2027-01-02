/**
 * "Buy stop btc 52000 $1000 stop 2%", "buy btc above 52000": an entry that the exchange holds until the price breaks through, and that goes by itself
 * then. "If btc crosses 52000, buy $1000" can mean it too, and stands beside the order that asks first. What to do then is read by the same reader as
 * for that one, at the price it waits for, so both say the same size and the same stop.
 */
import type { Dec, Draft, Market } from '../../plug.ts';
import { noBetter } from '../cents.ts';
import { cmp, div, mul } from '../dec.ts';
import { reviewStop } from '../exits.ts';
import { HELD_THERE } from '../waits.ts';
import { size as coins, price } from '../format.ts';
import { breakInEnglish, SELL_LATER, waitsToBreak } from './breakout-words.ts';
import { label, type Shelf } from './markets.ts';
import { make } from './newer-lines.ts';
import { ownCoin } from './own-sale.ts';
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
  /** One price that an order can wait for: no share, no leverage and no length of time. */
  AT = String.raw`\$?\d(?:[\d.,]*\d)?k?(?![\w%])(?!\s*(?:%|percent\b|(?:secs?|seconds?|mins?|minutes?|h|hrs?|hours?|d|days?|weeks?|months?)\b))`,
  TO = String.raw`(?:[\s,]*\b(?:at|of|is|the|a|price|level|mark|past|through|out|up|down|above|over|below|under|from|to)\b)*\s*@?\s*`,
  IF = String.raw`(?:if|when|once|whenever|after|as\s+soon\s+as)`,
  /** "If it breaks 60.5", "on a break of 60.5", "breakout 60.5", "stop entry 60.5", "buy stop 60.5", wherever it stands. Its number may be missing. */
  BREAKS: readonly RegExp[] = [
    new RegExp(
      `(?:\\b${IF}\\s+)?(?:\\b(?:it|price|the\\s+price|this|that)\\s+)?(?:\\b(?:on|upon)\\s+)?(?:\\b(?:an?|the)\\s+)?\\bbreak(?:s|ing|[\\s-]*out|[\\s-]*down|[\\s-]*through)?\\b(?![\\s-]*even)(?:\\s+(?:entry|order))*(${TO}(${AT}))?`,
      'i',
    ),
    new RegExp(`\\bstop[\\s-]+(?:(?:limit|market|order)[\\s-]+)*entry(?:[\\s-]+(?:limit|market|order|price))*\\b(${TO}(${AT}))?`, 'i'),
  ],
  TRIGGER = new RegExp(`\\btrigger(?:ed)?(?:\\s+price)?(${TO}(${AT}))`, 'i'),
  /** "Stop limit 60.5", "buy stop 60.5": what it comes in by only where its own stop stands somewhere else. Alone it is that stop. */
  SECOND = [
    new RegExp(`\\bstop[\\s-]+(?:limit|market|order)(?:[\\s-]+(?:limit|market|order|price))*\\b(${TO}(${AT}))`, 'i'),
    new RegExp(`(?<=\\b(?:buy|sell)[\\s-]+)stop\\b(${TO}(${AT}))`, 'i'),
  ],
  STOPS = /\b(?:stop|sl|stop[- ]?loss)\b/i,
  /** A stop limit has two prices, and one was said. */
  CAPPED = /\bstop[\s-]+(?:(?:entry|order)[\s-]+)*limit\b/i,
  /** "Above 60.5" somewhere behind the rest. The price of its stop may stand before it, and a share may not. */
  BEYOND = new RegExp(
    `(?<!\\b(?:stop|sl|loss|target|tp|profit|limit|risk)\\s+)(?<!(?:%|percent)\\s+)\\b(above|over|below|under)\\s+(${AT})`,
    'i',
  ),
  /** "If it crosses 60.5", "once it clears 60.5": said of a price it goes through. A close is waited for by another order. */
  CROSSES = new RegExp(
    `\\b${IF}\\s+(?:(?:it|price|the\\s+price)\\s+)?(?:crosses|clears|reclaims|hits|reaches|touches|(?:goes|gets|moves|trades|is|rises|climbs|falls|drops)(?=\\s+(?:above|over|below|under|through|past)\\b))(${TO}(${AT}))`,
    'i',
  ),
  /** One exit or one setting, wherever it stands. */
  EXIT =
    /(?:\b(?:with|and|an?|my)\s+)*(?:\b(?:no stop|without (?:an? )?stop|no target|without (?:an? )?target)\b|\b\d{1,3}x\b(?:\s+lev(?:erage)?\b)?|\blev(?:erage)?\s+\d{1,3}x?\b|\b(?:stop(?:[- ]?loss)?|sl|target|tp|take[- ]?profit)\b(?:\s+(?:at|of|to|is|price|below|above|under|over))*\s*@?\s*\$?\d(?:[\d.,]*\d)?(?:k|r)?(?:\s*(?:%|percent\b))?(?![\w%]))/gi,
  /** Said of a trade that is open, or asked. None of it opens one. */
  OTHER =
    /\b(?:close|exit|reduce|cut|trim|add|flip|reverse|cancel|move|alert|tell|notify|ping|warn|remind|wake|what|why|how|which|where|should|did|does|would|backtest|test|not|never|don.?t|or|unless|closes|closed|set|note)\b/i,
  SIDES = /\b(?:go(?:ing)?\s+|open\s+(?:an?\s+)?)?(buy|sell|long|short)(?:ing)?\b/gi,
  LOOSE =
    /\b(?:(?:can|could) you|let.?s|with|if|when|once|and|then|only|but|please|pls|i|want|would|like|me|go|this|trade|position|entry)\b|[,;:]/gi,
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
  /** "If it crosses 60.5": the order that asks first stands first where it reads the whole sentence. */
  readonly crosses?: boolean;
  /** A stop limit of which only the one price was said. */
  readonly capped?: boolean;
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
const cut = (rest: string): [string, string] => {
  const at = REST.exec(rest)?.index ?? rest.length;
  return [rest.slice(0, at), rest.slice(at)];
};
/** "Long sol $1500 stop entry 60.5 stop 58", "buy sol $1500 if it breaks 60.5 stop 2%": the breakout stands anywhere, and the rest in any order. */
function anywhere(line: string, near: (coin: string, at: Dec) => boolean): Said | null {
  if (OTHER.test(line)) return null;
  const sides = new Set([...line.matchAll(SIDES)].map((x) => sideOf(x[1]!)));
  if (sides.size > 1) return null;
  const side = [...sides][0] ?? null,
    beside = (x: RegExpExecArray | null): boolean => !!x && STOPS.test(line.slice(0, x.index) + line.slice(x.index + x[0].length)),
    plain =
      BREAKS.map((form) => form.exec(line)).find((x) => x && (x[2] || side)) ??
      (side ? TRIGGER.exec(line) : null) ??
      SECOND.map((form) => form.exec(line)).find(beside) ??
      null,
    beyond = plain || !side || new RegExp(`\\b${IF}\\b`, 'i').test(line) ? null : BEYOND.exec(line),
    crosses = side && !plain && !beyond ? CROSSES.exec(line) : null,
    hit = plain ?? crosses ?? beyond;
  if (!hit) return null;
  // "Target 5 above 52000" is a distance: only a price can stand before the one it waits for.
  const last = beyond && /\b(?:stop|sl|loss|target|tp|profit)\s+(?:at\s+)?\$?(\d[\d.,]*k?)\s*$/i.exec(line.slice(0, beyond.index));
  if (last) {
    const [a, b] = [digits(last[1]!), digits(beyond[2]!)];
    if (!a || !b || cmp(mul(a, '2', 'half-up'), b) < 0) return null;
  }
  const way = /\b(above|over|below|under)\b/i.exec(hit[0])?.[1]?.toLowerCase(),
    up = way ? /above|over/.test(way) : null;
  // "Buy btc if it breaks below 48000" buys lower, which is no breakout for a long.
  if (up !== null && side && up !== (side === 'long')) return null;
  // Without a side it is an order only where it is called one, or says how much.
  if (!side && !/entry|order/i.test(hit[0]) && !/\$\s?\d/.test(line.replace(hit[0], ' '))) return null;
  const rest = `${line.slice(0, hit.index)} ${line.slice(hit.index + hit[0].length)}`,
    exits = rest.match(EXIT) ?? [],
    tail = exits.map((one) => one.trim().replace(/^(?:with|and)\s+/i, '')).join(' '),
    head = rest.replace(EXIT, ' ').replace(SIDES, ' '),
    limits = LIMIT.exec(head)?.[0] ?? '',
    price = hit[2] ? digits(hit[2]) : null;
  if (hit[2] && price === null) return null;
  const x = told(side, `${head.replace(LIMIT, ' ').replace(LOOSE, ' ')} ${limits}`, tail, price, near);
  return (
    x && { ...x, either: !!price && (!plain || new RegExp(`\\b${IF}\\b`, 'i').test(line)), crosses: !!crosses, capped: CAPPED.test(hit[0]) }
  );
}
function saidIn(text: string, near: (coin: string, at: Dec) => boolean): Said | null {
  const line = breakInEnglish(text.trim().replace(/[?!.;]+$/, ''));
  for (const form of NAMED) {
    const x = form.exec(line);
    if (!x) continue;
    // "Buy stop btc above 52000" says it twice.
    const [head, tail] = cut(x[2]!.replace(/\b(?:above|over|below|under)\b/i, 'at'));
    const said = told(sideOf(x[1]!), head, tail, null, near);
    if (said) return { ...said, capped: CAPPED.test(line) };
  }
  const bare = SIDELESS.exec(line),
    said = bare && line.search(SIDES) < 0 ? told(null, ...cut(bare[1]!), null, near) : null;
  if (said) return said;
  return through(line, near) ?? anywhere(line, near);
}
/** "Buy $1000 btc above 52000 stop 2%", said in that order. */
function through(line: string, near: (coin: string, at: Dec) => boolean): Said | null {
  const x = THROUGH.exec(line);
  if (!x || REST.test(x[2]!) || /\b(?:if|when|once|limit|whenever)\b/i.test(x[2]!)) return null;
  const long = sideOf(x[1]!) === 'long';
  // "Buy btc below 48000" is a limit order.
  if (/^(?:above|over)$/i.test(x[3]!) !== long || waitsToBreak(x[2]!)) return null;
  const [more, tail] = cut(x[5]!);
  if (waitsToBreak(more)) return null;
  return told(long ? 'long' : 'short', `${x[2]} ${more}`, tail, digits(x[4]!), near);
}

const offered = (s: Seen): boolean => val(s.plug.stopEntries?.read() ?? { is: 'unknown', why: '' }) === true;
const marked = (s: Seen, m: Market): Dec | null => val(s.plug.quote(m.id).read())?.mark ?? null;
/** The market of futures it is for: a coin itself waits for no breakout. */
function future(s: Seen, names: Shelf, coin: string): Market | null {
  const m = coin ? marketBy(s, names, coin) : s.here ? (names.by.get(s.here) ?? null) : null;
  return !m || m.kind === 'perp' ? m : ([...names.by.values()].find((one) => one.kind === 'perp' && one.base === m.base) ?? null);
}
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
    /** The loss its review leads with. */ cost = reviewStop(draft, preview).makes,
    exits = [
      preview.size ? `${coins(preview.size, m.sizeStep)} ${m.base}` : null,
      draft.kind === 'limit' && draft.price ? `limit ${shown(draft.price)}` : null,
      draft.stop === 'none' ? 'no stop' : `stop ${shown(draft.stop)}${cost ? ` (${price(noBetter(cost), '0.01')} USDC)` : ''}`,
      draft.target === 'none' ? null : `target ${shown(draft.target)}`,
    ].filter(Boolean);
  return make(
    STOP_ENTRY,
    `Stop entry: ${d.side === 'long' ? 'buy' : 'sell'} ${label(m, names.by)} ${d.side === 'long' ? 'above' : 'below'} ${shown(at)}`,
    `${exits.join(' · ')}. ${allow ?? HELD_THERE}`,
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
/** "Sell", and nowhere "short": it may as well mean the coin somebody has. */
const justSells = (line: string): boolean => /\bsell(?:ing)?\b/i.test(line) && !/\bshort\b/i.test(line);
/** "Sell my btc if it breaks 48000": what is theirs is sold, and never a short opened beside it. */
function sellsTheirs(s: Seen, names: Shelf, text: string): boolean {
  const line = breakInEnglish(text);
  return (
    justSells(line) &&
    (!!ownCoin(line, (word) => !!marketBy(s, names, word)) ||
      /\b(?:my|our) (?:\w+ )?(?:positions?|trades?|longs?|bags?|holdings?|coins?|tokens?|crypto|stuff)\b/i.test(line))
  );
}
/** "Sell 0.5 btc if it breaks 48000", typed by somebody who has Bitcoin: with no stop named, nobody can tell a sale from a short. */
const sellsOrShorts = (s: Seen, m: Market, text: string): boolean => {
  const line = breakInEnglish(text);
  return (
    justSells(line) && !STOPS.test(line) && !!val(s.plug.holdings?.read())?.some((one) => one.asset === m.base && cmp(one.amount, '0') > 0)
  );
};
function meant(s: Seen, names: Shelf, text: string): { said: Said; market: Market | null; side: 'long' | 'short' | null } | null {
  if (sellsTheirs(s, names, text)) return null;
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
  const off = (words: string, next: readonly string[] = [], title = 'Stop entry'): Row =>
    make(STOP_ENTRY, title, '', words, words, { next });
  if (!x) {
    // "Vende mis btc si rompe 48000": the reader of a sale that waits knows it in English only, so that is offered.
    const line = breakInEnglish(text);
    if (line === text || !waitsToBreak(line) || !sellsTheirs(s, names, text)) return null;
    return off(SELL_LATER, s.plug.waits?.look(line, s.here)?.problem === null ? [line] : [], 'Sell later');
  }
  const { said } = x,
    // What the order that asks first reads whole stays with it where a sentence can only mean that one, or means it first.
    asks = said.either && s.plug.waits?.look(text, s.here)?.problem === null;
  // "If btc breaks 52000, buy eth" names two coins, and only that one waits for another coin's price.
  if (asks && (said.crosses || !x.market)) return null;
  if (!x.market) return off(said.coin ? `I don’t know “${said.coin}”.` : 'Which market?');
  const coin = coinWord(names, x.market),
    { market } = x,
    title = `Stop entry in ${label(market, names.by)}`,
    mark = marked(s, market),
    shown = (p: Dec): string => price(p, market.priceStep(p));
  if (x.side === 'short' && sellsOrShorts(s, market, text)) {
    const then = s.plug.waits?.look(text, s.here)?.ask?.draft;
    // The order that asks first knows it as the sale of their coin.
    if (then && !(then.do === 'open' && then.side === 'short')) return null;
    const at = said.price ?? mark;
    // Their coin can't wait for a lower price, so what is offered of it is the sale at once, and it says so.
    return off(
      `You have ${market.base}. Sell it now, or go short${at ? ` below ${shown(at)}` : ''}?`,
      at
        ? [
            `sell ${said.size ? `${said.size.replace(/ .*$/, '')} of ` : ''}my ${market.base.toLowerCase()}`,
            `short ${coin} below ${at} ${said.size ?? '$500'} ${said.tail || 'stop 2%'}`,
          ]
        : [],
      title,
    );
  }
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
  if (passed && asks && said.either && /\b(?:if|when|once|whenever)\b/i.test(text)) return null;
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
  if (said.capped && !said.limit)
    return off('At which limit?', [`${verb} stop ${coin} ${said.price} limit ${said.price} ${said.size} ${said.tail || 'stop 2%'}`], title);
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
