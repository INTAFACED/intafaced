import type { WaitFrame } from '@intafaced/contracts/alert-wait';
import { movableAmount, type MoveAsk, type MoveAskTab } from '../shared/move-ask';
import { readConvert, type ConvertAsk } from './search-convert';
import {
  isPlanWord,
  readBehindName,
  readForget,
  readNumber,
  readPartOff,
  readPlan,
  readSave,
  type CoinWords,
  type PlannedAsk,
  type SavedLines,
} from './search-plan';

export { readNumber, type CoinWords };

export type AskedAmount =
  { in: 'dollars'; amount: string } | { in: 'coins'; amount: string } | { in: 'either'; amount: string } | { in: 'share'; percent: number };
export type AskedVenue = 'any' | 'futures' | 'spot';
/** "My btc short": the side of the position that was named. Another one is never taken for it. */
export type HeldSide = 'long' | 'short';

export type SearchAsk =
  | {
      verb: 'buy' | 'sell';
      venue: AskedVenue;
      coin: string | null;
      amount: AskedAmount | null;
      limit: string | null;
      unread: readonly string[];
    }
  /**
   * `every`: "all" or "everything" was said, and no side or coin that leaves some of it out. A close says a percent, or an amount in coins
   * and then no percent, so that nobody takes the amount for all of it.
   */
  | ({ verb: 'close'; coin: string | null; side?: HeldSide; every?: true; unread: readonly string[] } & (
      { percent: number; amount?: undefined } | { percent: null; amount: string }
    ))
  | { verb: 'stop'; coin: string | null; price: string | null; side?: HeldSide; unread: readonly string[] }
  /** `limits`: only limit orders were named, so no stop goes along. `one`: "my order", and not "my orders". */
  | { verb: 'cancel'; coin: string | null; side: 'buy' | 'sell' | null; limits?: true; one?: true; unread: readonly string[] }
  | { verb: 'alert'; coin: string | null; price: string | null; crosses: 'above' | 'below' | null; unread: readonly string[] }
  | WaitAsk
  | PlannedAsk
  | RiskAsk
  | ConvertAsk;

/** An order that waits: what has to happen, and what to prepare then. Whatever is still missing is null. */
export interface WaitAsk {
  verb: 'wait';
  coin: string | null;
  /** The price must be there when a candle closes, not only be reached. */
  closes: boolean;
  frame: WaitFrame | null;
  crosses: 'above' | 'below' | null;
  price: string | null;
  act: WaitedAct | null;
  /** The words of the part after the condition, to finish a sentence that is half typed. */
  rest: string;
  unread: readonly string[];
}
export type WaitedAct = Extract<SearchAsk, { verb: 'buy' | 'sell' | 'close' | 'stop' }>;

export type RiskAsk =
  | { verb: 'risk'; about: 'all' | 'stops' | 'weekend' | 'offline'; coin: null; unread: readonly string[] }
  | {
      verb: 'risk';
      about: 'move';
      coin: string | null;
      /** What moves when no single coin is named. */
      group: 'all' | 'stocks' | 'crypto' | null;
      falls: boolean;
      by: { percent: string } | { price: string };
      unread: readonly string[];
    };

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const BUY = words('buy long purchase');
const SELL = words('sell short');
const FUTURES_ONLY = words('long short');
const EVERYTHING = words('all everything');
const CLOSE = words('close exit flatten');
const CANCEL = words('cancel');
const STOP = words('stop protect stop-loss stoploss');
const TRADES_OUTRIGHT = words('buy purchase sell');
const ALERT = words('tell alert notify remind ping');
const DOLLARS = words('usd usdc dollar dollars buck bucks worth');
const COINS = words('coin coins token tokens');
const ABOVE = words('above over rises rise past tops up >');
const BELOW = words('below under drops drop falls fall dips dip down <');
const FUTURES = words('futures perp perps perpetual perpetuals');
const SHARES: ReadonlyMap<string, number> = new Map([
  ['half', 50],
  ['quarter', 25],
  ['all', 100],
  ['everything', 100],
  ['max', 100],
  ['whole', 100],
  ['full', 100],
]);
const POLITE = 'my me i of the a an please to for with in on want can you now';
const FILLER = {
  /** "Some" leaves the amount open, which the ticket asks for. Of a position or of orders it is a part nobody named. */
  trade: words(`${POLITE} some market`),
  close: words(`${POLITE} position positions trade trades long short open market`),
  stop: words(`${POLITE} put set add move place loss position trade long short it at if when hits falls drops rises price order`),
  cancel: words(`${POLITE} order orders open all every everything resting waiting limit limits`),
  alert: words(`${POLITE} when if once hits hit reaches reach gets get goes go is at it price trades touches let know crosses`),
} as const;

const ALSO_PLAIN_WORDS: ReadonlySet<string> = new Set(
  [BUY, SELL, CLOSE, CANCEL, STOP, ALERT, DOLLARS, COINS, ABOVE, BELOW, FUTURES, SHARES.keys(), ...Object.values(FILLER)].flatMap((set) => [
    ...set,
  ]),
);

const ADDS = words('add place');
const NAMES_ONE = words('a an the my');
const OF_WHAT = words('of my the');
/** Said in words that mean nothing by themselves. Nothing here waits for a market to open, so then nothing goes now either. */
const AT_THE_OPEN = /\b(?:at|on|by|before|after|until|till) (?:the )?open\b(?! (?:position|trade|long|short|order)s?\b)/;

const NAME_WORDS_MOST = 3;
const ZERO_SO_FAR = /^[$@]?0*\.?0*$/;
const POINT_JUST_TYPED = /\d\.$/;

type Piece =
  | { is: 'word'; text: string }
  | { is: 'coin'; coin: string }
  | { is: 'number'; amount: string; dollars: boolean }
  | { is: 'percent'; percent: number };

function piecesOf(text: string, coins: CoinWords, plainWordsNameCoins = false, plain = ALSO_PLAIN_WORDS): Piece[] {
  const tokens = text.toLowerCase().replaceAll('’', "'").split(/\s+/).filter(Boolean);
  const out: Piece[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const named = coinAt(tokens, at, coins, plainWordsNameCoins, plain);
    if (named) {
      out.push({ is: 'coin', coin: named.coin });
      at += named.words - 1;
      continue;
    }
    const token = tokens[at]!;
    const stillTyped = at === tokens.length - 1;
    if (stillTyped && ZERO_SO_FAR.test(token)) continue;
    out.push(...pieceOf(stillTyped && POINT_JUST_TYPED.test(token) ? token.slice(0, -1) : token, coins));
  }
  return out;
}

function coinAt(
  tokens: readonly string[],
  at: number,
  coins: CoinWords,
  plainWordsNameCoins: boolean,
  plainWords: ReadonlySet<string>,
): { coin: string; words: number } | null {
  for (let count = Math.min(NAME_WORDS_MOST, tokens.length - at); count > 0; count--) {
    const coin = coins.get(tokens.slice(at, at + count).join(' '));
    const plain = count === 1 && plainWords.has(tokens[at]!);
    if (coin && (!plain || (plainWordsNameCoins && at > 0 && !DOLLARS.has(tokens[at]!)))) return { coin, words: count };
  }
  return null;
}

function pieceOf(token: string, coins: CoinWords): Piece[] {
  if (token.startsWith('@') && token.length > 1) return [{ is: 'word', text: 'at' }, ...pieceOf(token.slice(1), coins)];
  if (token === '@') return [{ is: 'word', text: 'at' }];
  const percent = /^(\d{1,3})%$/.exec(token)?.[1];
  if (percent) {
    const share = Number(percent);
    return share >= 1 && share <= 100 ? [{ is: 'percent', percent: share }] : [{ is: 'word', text: token }];
  }
  const dollars = token.startsWith('$') || token.endsWith('$');
  const bare = dollars ? token.replace(/^\$|\$$/g, '') : token;
  const amount = readNumber(bare);
  if (amount !== null) return [{ is: 'number', amount, dollars }];
  const joined = /^([\d.,]+k?)([a-z]+)$/.exec(bare);
  const unit = joined?.[2];
  const joinedAmount = joined ? readNumber(joined[1]!) : null;
  if (unit && joinedAmount !== null) {
    if (DOLLARS.has(unit)) return [{ is: 'number', amount: joinedAmount, dollars: true }];
    const coin = coins.get(unit);
    if (coin)
      return [
        { is: 'number', amount: joinedAmount, dollars },
        { is: 'coin', coin },
      ];
  }
  return [{ is: 'word', text: token }];
}

type PlainAsk = Exclude<SearchAsk, WaitAsk | PlannedAsk | RiskAsk | ConvertAsk>;
type Verb = PlainAsk['verb'];
function verbOf(pieces: readonly Piece[]): { verb: Verb; at: number } | null {
  const find = (set: ReadonlySet<string>) => pieces.findIndex((piece) => piece.is === 'word' && set.has(piece.text));
  const first = pieces[0];
  const opens = first?.is === 'word' && (BUY.has(first.text) || SELL.has(first.text));
  const guards = find(STOP) >= 0 && find(TRADES_OUTRIGHT) < 0 && !opens;
  for (const [verb, set] of [
    ['cancel', CANCEL],
    ['close', CLOSE],
    ['alert', ALERT],
    ...(guards ? [['stop', STOP] as const] : []),
    ['buy', BUY],
    ['sell', SELL],
  ] as const) {
    const at = find(set);
    if (at >= 0) return { verb, at };
  }
  const letMeKnow = pieces.findIndex(
    (piece, i) =>
      piece.is === 'word' && piece.text === 'let' && pieces.some((later, j) => j > i && later.is === 'word' && later.text === 'know'),
  );
  return letMeKnow >= 0 ? { verb: 'alert', at: letMeKnow } : null;
}

const RISK_TOPICS: readonly (readonly ['all' | 'stops' | 'weekend' | 'offline', RegExp])[] = [
  [
    'offline',
    /\boffline\b|\b(lose|losing|without) (my |the )?(internet|connection|wifi)\b|\b(close|shut) (my |the )?(laptop|computer|phone)\b/,
  ],
  ['weekend', /\bweekends?\b/],
  ['stops', /\b(no|without|missing) (a )?stop([ -]?loss)?(es|s)?\b/],
  ['all', /\b(hurts?|my (biggest )?risks?|at risk|(can|could) go wrong|liquidated( first)?|(can|could|would|do) i lose)\b/],
];
const TRADES = words('buy purchase sell cancel');
const ASKS_FOR_ALERT = /\b(tell|alert|notify|remind|ping|let)\b.*\b(when|if|once|at|know)\b/;
const MOVE_OPENS = /^(?:(?:and )?what if|what happens (?:if|when)|how much (?:do|would|will|could) i lose if|suppose)\s+/;
const FALLS = words('fall falls drop drops crash crashes dip dips sink sinks tank tanks dump dumps lose loses');
const RISES = words('rise rises pump pumps rally rallies jump jumps gain gains climb climbs');
const REACHES = words('hit hits reach reaches touch touches');
const GOES = words('go goes is moves move');
const GROUPS: ReadonlyMap<string, 'all' | 'stocks' | 'crypto'> = new Map([
  ...['everything', 'it all', 'all', 'market', 'markets', 'prices', 'all prices', 'every price', 'all markets'].map(
    (w) => [w, 'all'] as const,
  ),
  ...['stocks', 'stock market', 'stocks and funds', 'shares'].map((w) => [w, 'stocks'] as const),
  ...['crypto', 'coins', 'all coins', 'crypto market'].map((w) => [w, 'crypto'] as const),
]);
const USUAL_MOVE = '10';
const MOST_PERCENT = { falls: 100, rises: 1000 } as const;

function readMoveAsk(text: string, coins: CoinWords): RiskAsk | null {
  const opens = MOVE_OPENS.exec(text);
  if (!opens) return null;
  const said = text.slice(opens[0].length).split(' ').filter(Boolean);
  const at = said.findIndex((word, i) => i > 0 && [FALLS, RISES, REACHES, GOES].some((set) => set.has(word)));
  if (at < 0) return null;
  const who = said
    .slice(0, at)
    .join(' ')
    .replace(/^(?:the price of|the|my|all my) /, '');
  const how = said.slice(at);
  const group = GROUPS.get(who) ?? null;
  const coin = group ? null : (coins.get(who) ?? null);
  const unread = group || coin ? [] : [who];
  const down = how.some((word) => FALLS.has(word) || word === 'down');
  const up = how.some((word) => RISES.has(word) || word === 'up');
  if (GOES.has(how[0]!) && !down && !up && !how.includes('to')) return null;
  const target = how.includes('to') || REACHES.has(how[0]!);
  let number: string | null = null;
  for (const word of how) {
    const digits = word.replace(/^\$/, '').replace(/%$/, '');
    const read = readNumber(digits);
    if (read !== null && number === null) number = read;
    else if (!/^(?:by|to|down|up|another|percent|per|cent|%|\$|or|so|now|usd|usdc|dollars)$/.test(word) && word !== how[0])
      unread.push(word);
  }
  const percent = how.some((word) => word.endsWith('%') || word === 'percent');
  const base = { verb: 'risk', about: 'move', coin, group } as const;
  if (target && !percent) {
    if (number === null) return null;
    return { ...base, falls: !up, by: { price: number }, unread: group ? [...unread, number] : unread };
  }
  const by = number ?? USUAL_MOVE;
  const falls = !up;
  if (Number(by) > MOST_PERCENT[falls ? 'falls' : 'rises']) unread.push(`${by}%`);
  return { ...base, falls, by: { percent: by }, unread };
}

/** A question about what an account could lose. Read before the trading words, because "no stop" holds one and asks for nothing to be placed. */
function readRisk(typed: string, coins: CoinWords): RiskAsk | null {
  const text = typed
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/[?!]|,(?!\d)/g, ' ')
    .trim()
    .split(/\s+/)
    .join(' ');
  if (coins.has(text) || ASKS_FOR_ALERT.test(text) || text.split(' ').some((word) => TRADES.has(word))) return null;
  const topic = RISK_TOPICS.find(([, asks]) => asks.test(text));
  if (topic && topic[0] !== 'all') return { verb: 'risk', about: topic[0], coin: null, unread: [] };
  return readMoveAsk(text, coins) ?? (topic ? { verb: 'risk', about: 'all', coin: null, unread: [] } : null);
}

const NOTHING_SAVED: SavedLines = new Map();
const isPlain = (word: string) => WAIT_WORDS.has(word) || MOVES.has(word) || word === 'save' || word === 'forget';

/** `opens`: whether a word already opens something else here, a page for one, so that no line can be kept under it. */
export function readAsk(
  text: string,
  coins: CoinWords,
  saved: SavedLines = NOTHING_SAVED,
  opens: (word: string) => boolean = () => false,
): SearchAsk | null {
  const read = (line: string) => readLine(line, coins);
  return (
    readSave(text, coins, (word) => isPlain(word) || opens(word), read) ??
    readForget(text, saved) ??
    readByName(text, coins, saved, read) ??
    read(text) ??
    readConvert(text, coins)
  );
}

/** "scalp eth 500": the line kept under that name, for another coin or with another figure. Anything that doesn't fit makes it nothing. */
function readByName(text: string, coins: CoinWords, saved: SavedLines, read: (line: string) => SearchAsk | null): SearchAsk | null {
  const called = readBehindName(text, coins, saved);
  const ask = called && read(called.line);
  if (!called || !ask) return null;
  const { name, coin, figure, percent, unread } = called;
  const no = (why: 'prices' | 'figure'): SearchAsk => ({ verb: 'saved', coin: coin ?? ask.coin, name, why, unread: [] });
  if (unread.length) return { verb: 'saved', coin: coin ?? ask.coin, name, why: 'figure', unread };
  if (coin === null && figure === null && percent === null) return ask;
  const elsewhere = coin !== null && ask.coin !== null && coin !== ask.coin;
  const on = coin ?? ask.coin;
  const amountOf = (said: AskedAmount | null): AskedAmount | null =>
    !figure ? said : { in: figure.dollars ? 'dollars' : said && said.in !== 'share' ? said.in : 'either', amount: figure.amount };
  switch (ask.verb) {
    case 'plan': {
      const priced = ask.entry !== null || ask.bare !== null || (ask.stop && ask.stop.unit !== 'percent') || ask.target?.unit === 'price';
      if (elsewhere && priced) return no('prices');
      if (percent !== null) return no('figure');
      if (!figure) return { ...ask, coin: on };
      if (ask.risk !== null) return { ...ask, coin: on, risk: figure.amount };
      const to = figure.dollars ? 'dollars' : ask.amount?.in;
      // A bare number behind the coin's name is the entry, and it stays. Anywhere else it may be the entry or the amount.
      if (ask.amount === null && ask.bare !== null && !(to && ask.bare.behindName)) return no('figure');
      return to
        ? { ...ask, coin: on, amount: { in: to, amount: figure.amount } }
        : { ...ask, coin: on, bare: { amount: figure.amount, behindName: false } };
    }
    case 'buy':
    case 'sell':
      if (elsewhere && ask.limit !== null) return no('prices');
      return percent !== null ? no('figure') : { ...ask, coin: on, amount: amountOf(ask.amount) };
    case 'close':
      if (figure) return no('figure');
      return percent === null ? { ...ask, coin: on } : { ...ask, coin: on, percent, amount: undefined };
    case 'breakeven':
      return figure || (percent !== null && (ask.closes === null || percent >= 100))
        ? no('figure')
        : { ...ask, coin: on, closes: percent ?? ask.closes };
    case 'flip':
      return figure || percent !== null ? no('figure') : { ...ask, coin: on };
    default:
      return no('figure');
  }
}

function readLine(text: string, coins: CoinWords): SearchAsk | null {
  const ask = readWords(text, coins);
  const later = AT_THE_OPEN.exec(text.toLowerCase())?.[0];
  return ask && later && !ask.unread.length && ask.verb !== 'risk' ? { ...ask, unread: [later] } : ask;
}

function readWords(text: string, coins: CoinWords): SearchAsk | null {
  const waits = readWait(text, coins);
  if (waits !== 'no condition') return waits;
  const risk = readRisk(text, coins);
  if (risk) return risk;
  const planned = readPlan(text, coins);
  if (planned) return planned;
  const read = readPieces(piecesOf(text, coins)) ?? partOff(text, coins);
  if (read?.coin !== null || !(read.verb === 'buy' || read.verb === 'sell')) return read;
  const again = readPieces(piecesOf(text, coins, true));
  return again?.verb === read.verb && again.coin !== null && again.unread.length === 0 ? again : read;
}

function partOff(text: string, coins: CoinWords): PlainAsk | null {
  const part = readPartOff(text, coins);
  return part && { verb: 'close', ...part, unread: [] };
}

function readPieces(pieces: readonly Piece[]): PlainAsk | null {
  const found = verbOf(pieces);
  if (!found) return null;
  const { verb, at: verbAt } = found;
  const verbWord = pieces[verbAt];
  let venue: AskedVenue =
    (verb === 'buy' || verb === 'sell') && verbWord?.is === 'word' && FUTURES_ONLY.has(verbWord.text) ? 'futures' : 'any';
  let coin: string | null = null;
  let amount = null as { amount: string; unit: 'dollars' | 'coins' | null } | null;
  let percent: number | null = null;
  let limit: string | null = null;
  let crosses: 'above' | 'below' | null = null;
  let side: 'buy' | 'sell' | null = null;
  const unread: string[] = [];
  const filler = FILLER[verb === 'buy' || verb === 'sell' ? 'trade' : verb];
  /** "Add a stop to my btc" is about the stop. "Add to my btc, stop 1500" and "place btc long stop 1500" ask for a trade as well. */
  const aboutTrade = (at: number): boolean => {
    const stop = pieces.findIndex((later, j) => j > at && later.is === 'word' && STOP.has(later.text));
    return stop < 0 || pieces.slice(at + 1, stop).some((one) => one.is !== 'coin' && !(one.is === 'word' && NAMES_ONE.has(one.text)));
  };
  const trading = verb === 'buy' || verb === 'sell';
  const priced = verb === 'alert' || verb === 'stop';
  /** "Close 0.2 of my sol": a number before a coin's name is an amount of that coin. Anywhere else it may be a price as well. */
  const countsCoins = (at: number): boolean =>
    pieces.slice(at + 1).find((one) => !(one.is === 'word' && OF_WHAT.has(one.text)))?.is === 'coin';

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    if (i === verbAt) continue;
    if (piece.is === 'coin') {
      if (coin === null || coin === piece.coin) coin = piece.coin;
      else unread.push(piece.coin);
    } else if (piece.is === 'percent') {
      if (percent === null && amount === null && (trading || verb === 'close')) percent = piece.percent;
      else unread.push(`${piece.percent}%`);
    } else if (piece.is === 'number') {
      if (amount === null && percent === null && (trading || priced))
        amount = { amount: piece.amount, unit: piece.dollars ? 'dollars' : null };
      else if (verb === 'close' && amount === null && percent === null && !piece.dollars && /[1-9]/.test(piece.amount) && countsCoins(i))
        amount = { amount: piece.amount, unit: 'coins' };
      else unread.push(piece.amount);
    } else {
      const next = pieces[i + 1];
      const word = piece.text;
      const share = SHARES.get(word);
      if (trading && (word === 'at' || word === 'limit')) {
        if (next?.is === 'word' && next.text === 'at' && word === 'limit') continue;
        if (next?.is === 'number' && limit === null) {
          limit = next.amount;
          i++;
        } else unread.push(word);
      } else if (word === '$' || DOLLARS.has(word) || COINS.has(word)) {
        const unit = COINS.has(word) ? 'coins' : 'dollars';
        if (priced && unit === 'dollars') continue;
        const target = amount ?? (next?.is === 'number' ? 'next' : null);
        if (target === 'next' && next?.is === 'number') {
          amount = { amount: next.amount, unit };
          i++;
        } else if (amount && (amount.unit === null || amount.unit === unit)) amount = { ...amount, unit };
        else unread.push(word);
      } else if (share !== undefined && (trading || verb === 'close')) {
        if (percent === null && amount === null) percent = share;
        else unread.push(word);
      } else if (trading && FUTURES.has(word)) venue = 'futures';
      else if (trading && word === 'spot') venue = 'spot';
      // An order buys or sells. "My short" is a position, and the stop of a long sells as well.
      else if (verb === 'cancel' && !FUTURES_ONLY.has(word) && (BUY.has(word) || SELL.has(word))) side = BUY.has(word) ? 'buy' : 'sell';
      else if (verb === 'alert' && (ABOVE.has(word) || BELOW.has(word))) crosses = ABOVE.has(word) ? 'above' : 'below';
      else if (verb === 'stop' && ADDS.has(word) && aboutTrade(i)) unread.push(word);
      else if (!filler.has(word) && !(verb === 'stop' && STOP.has(word))) unread.push(word);
    }
  }

  const said = (word: string) => pieces.some((piece) => piece.is === 'word' && piece.text === word);
  const [long, short] = [said('long'), said('short')];
  const named = long === short ? {} : { side: long ? ('long' as const) : ('short' as const) };
  if (long && short && !unread.length && (verb === 'close' || verb === 'stop')) unread.push('long short');
  switch (verb) {
    case 'cancel': {
      const limits = said('limit') || said('limits');
      const one = said('order') && !['orders', 'every', ...EVERYTHING].some(said);
      return { verb, coin, side, ...(limits ? { limits } : {}), ...(one ? { one } : {}), unread };
    }
    case 'close': {
      if (amount !== null) {
        // "2 sol positions" counts positions as well as coins.
        for (const many of ['positions', 'trades']) if (said(many)) unread.push(many);
        return { verb, coin, percent: null, amount: amount.amount, ...named, unread };
      }
      const every = coin === null && percent === 100 && [...EVERYTHING].some(said) && !long && !short;
      return { verb, coin, percent: percent ?? 100, ...named, ...(every ? { every } : {}), unread };
    }
    case 'alert':
      return { verb, coin, price: amount?.amount ?? null, crosses, unread };
    case 'stop':
      return { verb, coin, price: amount?.amount ?? null, ...named, unread };
    case 'buy':
    case 'sell':
      // Selling half is getting out of half. A short is a new trade, and half of nothing says no size.
      if (percent !== null && said('some')) unread.push('some');
      if (percent !== null && verbWord?.is === 'word' && verbWord.text === 'short') unread.push(`${verbWord.text} ${percent}%`);
      return {
        verb,
        venue,
        coin,
        limit,
        unread,
        amount: percent !== null ? { in: 'share', percent } : amount && { in: amount.unit ?? 'either', amount: amount.amount },
      };
    default:
      return verb satisfies never;
  }
}

const IF = words('if when once whenever');
const CLOSING = words('closes close closed closing');
const REACHING = words('hits hit reaches reached reach touches touched touch crosses crossed cross breaks break tags');
const WAIT_ABOVE = words(`${[...ABOVE].join(' ')} higher more greater >= ≥`);
const WAIT_BELOW = words(`${[...BELOW].join(' ')} lower less beneath <= ≤`);
const WAIT_FILLER = words(
  `${POLITE} price candle candles bar bars it its it's is are be goes go gets get trades moves at than usd usdc dollar dollars $`,
);
const JOINS = words(', then and ask');
/** What may stand before "when" in a sentence that starts with it. "Some of my" may not: it is a part of what follows. */
const BEFORE_IF = words(`${POLITE} market ,`);
const ACTS: ReadonlySet<string> = new Set(
  [BUY, SELL, CLOSE, STOP, CANCEL, ALERT, words('put set move add place let')].flatMap((set) => [...set]),
);
const WAIT_WORDS: ReadonlySet<string> = new Set(
  [ALSO_PLAIN_WORDS, IF, CLOSING, REACHING, WAIT_ABOVE, WAIT_BELOW, WAIT_FILLER, JOINS, ACTS].flatMap((set) => [...set]),
);

/** A candle a person can name, said before the numbers are read, so that "4 hours" is never the price 4. */
const FRAMES: readonly (readonly [RegExp, WaitFrame])[] = [
  [/\b(?:(?:1|one)[\s-]?(?:d|day)|24[\s-]?(?:h|hr|hours?)|d1|day|daily)\b/g, '1d'],
  [/\b(?:(?:4|four)[\s-]?(?:h|hrs?|hours?|hourly)|h4)\b/g, '4h'],
  [/\b(?:(?:1|one)[\s-]?(?:h|hr|hour)|h1|hour|hourly)\b/g, '1h'],
];
const FRAME_MARK = '\u2063';
const frameOf = (word: string): WaitFrame | null => (word.startsWith(FRAME_MARK) ? (word.slice(1) as WaitFrame) : null);

const wordOf = (piece: Piece | undefined): string | null => (piece?.is === 'word' ? piece.text : null);
const saidAs = (piece: Piece): string =>
  piece.is === 'word'
    ? (frameOf(piece.text) ?? piece.text)
    : piece.is === 'coin'
      ? piece.coin.toLowerCase()
      : piece.is === 'percent'
        ? `${piece.percent}%`
        : piece.amount;

/**
 * A sentence with a condition. One that starts with "if" or "when" is read here or not at all: it can never fall through to a reading
 * that acts now. Behind an order ("close half if btc …") the condition is read the same way. Null: a question for the plain search.
 */
function readWait(text: string, coins: CoinWords): SearchAsk | null | 'no condition' {
  let said = text.toLowerCase().replaceAll(/[‘’]/g, "'").replaceAll(/["“”]/g, ' ');
  for (const [name, frame] of FRAMES) said = said.replaceAll(name, ` ${FRAME_MARK}${frame} `);
  said = said.replaceAll(/[<>]=?|[≤≥]/g, ' $& ').replaceAll(/[,;:.!?…]+(?=\s|$)|,(?=[a-z])/g, ' , ');
  const pieces = piecesOf(said, coins, false, WAIT_WORDS);
  const start = pieces.findIndex((piece) => !(piece.is === 'word' && BEFORE_IF.has(piece.text)));
  const at = pieces.findIndex((piece) => IF.has(wordOf(piece) ?? ''));
  if (at < 0) return 'no condition';
  if (at === start) return conditionThenAct(pieces.slice(at + 1));

  const lead = readPieces(pieces.slice(0, at).filter((piece) => wordOf(piece) !== ','));
  if (!lead || lead.verb === 'alert' || lead.verb === 'cancel' || (lead.verb === 'stop' && lead.price === null)) return 'no condition';
  const { rest: _, act, ...when } = readCondition(pieces.slice(at + 1));
  return {
    ...when,
    coin: when.coin ?? lead.coin,
    act: lead,
    rest: pieces.slice(0, at).map(saidAs).join(' '),
    unread: [...lead.unread, ...when.unread, ...act.map(saidAs)],
  };
}

function conditionThenAct(pieces: readonly Piece[]): SearchAsk | null {
  const { act: left, ...when } = readCondition(pieces);
  const aboutPrice = when.closes || when.crosses !== null || when.coin !== null || when.price !== null;
  if (!aboutPrice && !left.length && when.unread.length) return null;
  const act = left.length ? readPieces(left) : null;
  if (act?.verb === 'alert' && !when.closes && when.price !== null && !when.unread.length && !act.unread.length && act.price === null)
    return { verb: 'alert', coin: when.coin ?? act.coin, price: when.price, crosses: when.crosses, unread: [] };
  if (!act || act.verb === 'alert' || act.verb === 'cancel') return { ...when, act: null, unread: [...when.unread, ...left.map(saidAs)] };
  return { ...when, act, unread: [...when.unread, ...act.unread] };
}

/** Everything up to the first word that says what to do. "Close" is the candle's before its price and right behind its name. */
function readCondition(pieces: readonly Piece[]): Omit<WaitAsk, 'act'> & { act: Piece[] } {
  const when = { verb: 'wait', coin: null, closes: false, frame: null, crosses: null, price: null } as Omit<
    WaitAsk,
    'act' | 'rest' | 'unread'
  >;
  const unread: string[] = [];
  let touched = false;
  let at = 0;
  for (; at < pieces.length; at++) {
    const piece = pieces[at]!;
    const word = wordOf(piece);
    const before = wordOf(pieces[at - 1]);
    if (word === null) {
      if (piece.is === 'coin' && (when.coin === null || when.coin === piece.coin)) when.coin = piece.coin;
      else if (piece.is === 'number' && when.price === null) when.price = piece.amount;
      else unread.push(piece.is === 'coin' ? piece.coin : saidAs(piece));
      continue;
    }
    const candles =
      word === 'close' && before !== ',' && (when.price === null || (before !== null && (frameOf(before) !== null || before === 'candle')));
    if (ACTS.has(word) && !candles) break;
    const frame = frameOf(word);
    if (frame) {
      if (when.frame === null) when.frame = frame;
      else unread.push(frame);
    } else if (CLOSING.has(word)) when.closes = true;
    else if (REACHING.has(word)) touched = true;
    else if (WAIT_ABOVE.has(word) || WAIT_BELOW.has(word)) {
      const crosses = WAIT_ABOVE.has(word) ? 'above' : 'below';
      if (when.crosses === null || when.crosses === crosses) when.crosses = crosses;
      else unread.push(word);
    } else if (!WAIT_FILLER.has(word) && !(JOINS.has(word) && (when.price !== null || word === ','))) unread.push(word);
  }
  if (when.closes && touched) unread.push('closes');
  if (when.frame !== null && !when.closes) {
    if (touched) unread.push(when.frame);
    else when.closes = true;
  }
  const act = pieces.slice(at).filter((piece) => wordOf(piece) !== ',');
  return { ...when, act, rest: act.map(saidAs).join(' '), unread };
}

const MOVES: ReadonlyMap<string, MoveAskTab> = new Map([
  ['deposit', 'deposit'],
  ['withdraw', 'withdraw'],
  ['send', 'send'],
]);
const MOVE_FILLER = words(`${POLITE} money funds cash wallet`);
const NO_COINS: CoinWords = new Map();

/** "withdraw 5": which way money moves and how much. Null when any word is left over, so "send 5 btc" is never read as dollars. */
export function readMove(text: string): MoveAsk | null {
  let tab: MoveAskTab | null = null;
  let amount: string | null = null;
  let sized = false;
  for (const piece of piecesOf(text, NO_COINS)) {
    if (piece.is === 'number' || piece.is === 'percent' || (piece.is === 'word' && SHARES.has(piece.text))) {
      if (sized) return null;
      sized = true;
      if (piece.is === 'number') amount = piece.amount;
      continue;
    }
    if (piece.is !== 'word') return null;
    const move = MOVES.get(piece.text);
    if (move && tab === null) tab = move;
    else if (!(MOVE_FILLER.has(piece.text) || piece.text === '$' || DOLLARS.has(piece.text))) return null;
  }
  return tab && { tab, amount: movableAmount(amount) };
}

export function namedCoin(text: string, coins: CoinWords): string | null {
  return coins.get(text.trim().toLowerCase().split(/\s+/).join(' ')) ?? null;
}

const NEAR_LETTERS = 3;
/**
 * The coin a word was meant to be, when it is one slip away from its name. A word this box knows is not a slip ("save" is not Aave), and
 * neither is one that starts with another letter: that is the letter people get right, and "make" is not Cake.
 */
export function nearestCoin(text: string, coins: CoinWords): string | null {
  const typed = text.trim().toLowerCase();
  if (typed.length < NEAR_LETTERS || coins.has(typed) || isPlain(typed) || isPlanWord(typed)) return null;
  for (const [word, coin] of coins)
    if (word.length >= NEAR_LETTERS && (typed[0] === word[0] || typed[0] === word[1]) && oneSlipApart(typed, word)) return coin;
  return null;
}

function oneSlipApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  if (left.length <= 1 && right.length <= 1) return true;
  return left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0];
}
