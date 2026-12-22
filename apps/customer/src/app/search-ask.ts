import type { AskedLevel, AskedRisk, AskedTarget } from '../features/trade/screen/futures/asked-order';
import { parseAmount } from '../shared/money';
import {
  ABOVE,
  ALERT,
  AND,
  BELOW,
  BREAKEVEN,
  BUY,
  CANCEL,
  CLOSE,
  COINS,
  DOLLARS,
  ENTRY,
  EXCEPT,
  FILLER,
  FLIP,
  FUTURES,
  FUTURES_ONLY,
  IF,
  LEVERAGE,
  REDUCE,
  RISK,
  SELL,
  SHARES,
  STOP,
  TARGET,
  TRADES_OUTRIGHT,
  piecesOf,
  saysWord,
  words,
  type CoinWords,
  type Piece,
  type Span,
} from './search-pieces';

export type { CoinWords } from './search-pieces';
export type AskedAmount =
  { in: 'dollars'; amount: string } | { in: 'coins'; amount: string } | { in: 'either'; amount: string } | { in: 'share'; percent: number };
export type AskedVenue = 'any' | 'futures' | 'spot';
export type AskedStep =
  { do: 'close'; percent: number } | { do: 'stop'; at: 'entry' | string } | { do: 'target'; at: string } | { do: 'flip' };
export type Awaited = 'stop' | 'target' | 'risk' | 'price' | 'leverage' | 'keep';
export type AskedPart = 'risk' | 'stop' | 'target' | 'leverage' | 'amount' | 'limit';

interface Levels {
  risk?: AskedRisk;
  stop?: AskedLevel;
  target?: AskedTarget;
  leverage?: number;
  off?: { percent: string; toward: 'above' | 'below' };
  awaits?: Awaited;
}

export type TradeAsk = Levels & {
  verb: 'buy' | 'sell' | 'between';
  venue: AskedVenue;
  coin: string | null;
  amount: AskedAmount | null;
  limit: string | null;
  unread: readonly string[];
};

export type SearchAsk =
  | TradeAsk
  | { verb: 'close'; coin: string | null; percent: number; unread: readonly string[] }
  | { verb: 'stop'; coin: string | null; price: string | null; unread: readonly string[] }
  | { verb: 'cancel'; coin: string | null; side: 'buy' | 'sell' | null; unread: readonly string[] }
  | { verb: 'alert'; coin: string | null; price: string | null; crosses: 'above' | 'below' | null; unread: readonly string[] }
  | { verb: 'wait'; coin: string | null; price: string | null; crosses: 'above' | 'below' | null; unread: readonly string[] }
  | { verb: 'steps'; coin: string | null; side: 'long' | 'short' | null; steps: readonly AskedStep[]; unread: readonly string[] }
  | {
      verb: 'close-all';
      coin: null;
      keep: readonly string[];
      only: 'longs' | 'shorts' | 'winners' | 'losers' | null;
      awaits?: Awaited;
      unread: readonly string[];
    };

export interface ReadLine {
  ask: SearchAsk;
  unread: readonly Span[];
  parts: Partial<Record<AskedPart, Span>>;
}

type Verb = 'buy' | 'sell' | 'close' | 'stop' | 'cancel' | 'alert';
type Unread = Piece[];

const saidAs = (piece: Piece): string => {
  if (piece.is === 'word') return piece.text;
  if (piece.is === 'coin') return piece.coin;
  if (piece.is === 'number') return piece.amount;
  if (piece.is === 'percent') return `${piece.percent}%`;
  return `${piece.times}${piece.is === 'leverage' ? 'x' : 'r'}`;
};
const spanOf = ({ from, to }: Span): Span => ({ from, to });
const lineOf = (ask: SearchAsk, unread: Unread, parts: ReadLine['parts'] = {}): ReadLine => ({
  ask: { ...ask, unread: unread.map(saidAs) },
  unread: unread.map(spanOf),
  parts,
});

function verbOf(pieces: readonly Piece[]): { verb: Verb; at: number } | null {
  const find = (set: ReadonlySet<string>) => pieces.findIndex((piece) => saysWord(piece, set));
  const opens = saysWord(pieces[0], BUY) || saysWord(pieces[0], SELL);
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

export const readAsk = (text: string, coins: CoinWords): SearchAsk | null => readLine(text, coins)?.ask ?? null;

export function readLine(text: string, coins: CoinWords): ReadLine | null {
  const read = readPieces(piecesOf(text, coins));
  if (read === null || read.ask.coin !== null || !(read.ask.verb === 'buy' || read.ask.verb === 'sell')) return read;
  const again = readPieces(piecesOf(text, coins, true));
  return again?.ask.verb === read.ask.verb && again.ask.coin !== null && again.unread.length === 0 ? again : read;
}

function readPieces(pieces: readonly Piece[]): ReadLine | null {
  const plain = readPlain(pieces);
  const clean = plain !== null && plain.unread.length === 0;
  if (pieces.some((piece) => saysWord(piece, IF)) && !(clean && (plain.ask.verb === 'alert' || plain.ask.verb === 'stop'))) {
    const waits = readWait(pieces, plain !== null);
    if (waits) return waits;
  }
  return readCloseAll(pieces) ?? (clean ? plain : (readSteps(pieces) ?? readTrade(pieces) ?? plain));
}

function readPlain(pieces: readonly Piece[]): ReadLine | null {
  const found = verbOf(pieces);
  if (!found) return null;
  const { verb, at: verbAt } = found;
  let venue: AskedVenue = (verb === 'buy' || verb === 'sell') && saysWord(pieces[verbAt], FUTURES_ONLY) ? 'futures' : 'any';
  let coin: string | null = null;
  let amount = null as { amount: string; unit: 'dollars' | 'coins' | null } | null;
  let percent: number | null = null;
  let limit: string | null = null;
  let crosses: 'above' | 'below' | null = null;
  let side: 'buy' | 'sell' | null = null;
  let awaits: Awaited | undefined;
  const parts: ReadLine['parts'] = {};
  const unread: Unread = [];
  const filler = FILLER[verb === 'buy' || verb === 'sell' ? 'trade' : verb];
  const trading = verb === 'buy' || verb === 'sell';
  const priced = verb === 'alert' || verb === 'stop';

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    if (i === verbAt) continue;
    if (piece.is === 'coin') {
      if (coin === null || coin === piece.coin) coin = piece.coin;
      else unread.push(piece);
    } else if (piece.is === 'percent') {
      const share = wholeShare(piece.percent);
      if (share !== null && percent === null && amount === null && (trading || verb === 'close')) percent = share;
      else unread.push(piece);
    } else if (piece.is === 'number') {
      if (amount === null && percent === null && (trading || priced)) {
        amount = { amount: piece.amount, unit: piece.dollars ? 'dollars' : null };
        parts.amount = spanOf(piece);
      } else unread.push(piece);
    } else if (piece.is !== 'word') {
      unread.push(piece);
    } else {
      const next = pieces[i + 1];
      const word = piece.text;
      const share = SHARES.get(word);
      if (trading && (word === 'at' || word === 'limit')) {
        if (next?.is === 'word' && next.text === 'at' && word === 'limit') continue;
        if (next?.is === 'number' && limit === null) {
          limit = next.amount;
          parts.limit = spanOf(next);
          i++;
        } else if (!next) awaits = 'price';
        else unread.push(piece);
      } else if (word === '$' || DOLLARS.has(word) || COINS.has(word)) {
        const unit = COINS.has(word) ? 'coins' : 'dollars';
        if (priced && unit === 'dollars') continue;
        const target = amount ?? (next?.is === 'number' ? 'next' : null);
        if (target === 'next' && next?.is === 'number') {
          amount = { amount: next.amount, unit };
          parts.amount = spanOf(next);
          i++;
        } else if (amount && (amount.unit === null || amount.unit === unit)) amount = { ...amount, unit };
        else unread.push(piece);
      } else if (share !== undefined && (trading || verb === 'close')) {
        if (percent === null && amount === null) percent = share;
        else unread.push(piece);
      } else if (trading && FUTURES.has(word)) venue = 'futures';
      else if (trading && word === 'spot') venue = 'spot';
      else if (verb === 'cancel' && (BUY.has(word) || SELL.has(word))) side = BUY.has(word) ? 'buy' : 'sell';
      else if (verb === 'alert' && (ABOVE.has(word) || BELOW.has(word))) crosses = ABOVE.has(word) ? 'above' : 'below';
      else if (!filler.has(word) && !(verb === 'stop' && STOP.has(word))) unread.push(piece);
    }
  }

  switch (verb) {
    case 'cancel':
      return lineOf({ verb, coin, side, unread: [] }, unread);
    case 'close':
      return lineOf({ verb, coin, percent: percent ?? 100, unread: [] }, unread);
    case 'alert':
      return lineOf({ verb, coin, price: amount?.amount ?? null, crosses, unread: [] }, unread);
    case 'stop':
      return lineOf({ verb, coin, price: amount?.amount ?? null, unread: [] }, unread);
    case 'buy':
    case 'sell':
      return lineOf(
        {
          verb,
          venue,
          coin,
          limit,
          unread: [],
          amount: percent !== null ? { in: 'share', percent } : amount && { in: amount.unit ?? 'either', amount: amount.amount },
          ...(awaits ? { awaits } : {}),
        },
        unread,
        parts,
      );
    default:
      return verb satisfies never;
  }
}

function wholeShare(percent: string): number | null {
  const share = Number(percent);
  return Number.isInteger(share) && share >= 1 && share <= 100 ? share : null;
}

const REACHES = words('hits hit reaches reach at to gets touches trades crosses goes breaks break clears');

function readWait(pieces: readonly Piece[], acts: boolean): ReadLine | null {
  const from = pieces.findIndex((piece) => saysWord(piece, IF));
  const coin = pieces.find((piece) => piece.is === 'coin');
  let crosses: 'above' | 'below' | null = null;
  let price: string | null = null;
  for (let i = from + 1; i < pieces.length && price === null; i++) {
    const piece = pieces[i]!;
    if (saysWord(piece, ABOVE)) crosses = 'above';
    if (saysWord(piece, BELOW)) crosses = 'below';
    const said = pieces[i + 1];
    if (said?.is === 'number' && (saysWord(piece, ABOVE) || saysWord(piece, BELOW) || saysWord(piece, REACHES))) price = said.amount;
  }
  if (!coin || (price === null && !acts)) return null;
  const orders = [CLOSE, STOP, BUY, SELL, FLIP, REDUCE, TARGET, BREAKEVEN].some((set) => pieces.some((piece) => saysWord(piece, set)));
  return orders ? lineOf({ verb: 'wait', coin: coin.coin, price, crosses, unread: [] }, []) : null;
}

const ONLY: ReadonlyMap<string, 'longs' | 'shorts' | 'winners' | 'losers'> = new Map([
  ['longs', 'longs'],
  ['shorts', 'shorts'],
  ['winners', 'winners'],
  ['winning', 'winners'],
  ['losers', 'losers'],
  ['losing', 'losers'],
]);
const EVERY = words('everything all every');
const MANY = words('positions trades');
const ALL_FILLER = words('my the of please now market open positions trades position');

function readCloseAll(pieces: readonly Piece[]): ReadLine | null {
  const verb = pieces.findIndex((piece) => saysWord(piece, CLOSE));
  const except = pieces.findIndex((piece) => saysWord(piece, EXCEPT));
  const named = except < 0 ? pieces : pieces.slice(0, except);
  if (verb < 0 || named.some((piece) => piece.is !== 'word')) return null;
  const plural = named.some((piece) => saysWord(piece, MANY) || saysWord(piece, EVERY));
  const onlyOf = (piece: Piece) =>
    piece.is !== 'word'
      ? undefined
      : (ONLY.get(piece.text) ?? (plural && FUTURES_ONLY.has(piece.text) ? ONLY.get(piece.text + 's') : undefined));
  const only = named.map(onlyOf).find(Boolean) ?? null;
  if (only === null && !named.some((piece) => saysWord(piece, EVERY))) return null;
  const unread = named.filter(
    (piece, i) => i !== verb && onlyOf(piece) !== only && !saysWord(piece, EVERY) && !saysWord(piece, ALL_FILLER),
  );
  const keep: string[] = [];
  for (const piece of except < 0 ? [] : pieces.slice(except + 1)) {
    if (piece.is === 'coin') keep.push(piece.coin);
    else if (!saysWord(piece, AND) && !saysWord(piece, ALL_FILLER) && !(piece.is === 'word' && piece.text === 'for')) unread.push(piece);
  }
  const awaits = except >= 0 && !keep.length && !unread.length ? { awaits: 'keep' as const } : {};
  return lineOf({ verb: 'close-all', coin: null, keep, only, ...awaits, unread: [] }, unread);
}

const STEP_FILLER = words('my the a of on to at in by it for please now take move put set position trade back down');
const AHEAD = words('to at on in by of my the a position trade long short');
const OFF = words('off out');
const TO_ENTRY = words('entry breakeven break-even be');

function readSteps(pieces: readonly Piece[]): ReadLine | null {
  const mine = pieces.some((piece) => piece.is === 'word' && piece.text === 'my');
  const sided = pieces.some((piece) => saysWord(piece, BUY) || saysWord(piece, SELL));
  const acts = [CLOSE, REDUCE, FLIP, BREAKEVEN, OFF].some((set) => pieces.some((piece) => saysWord(piece, set)));
  if (sided && !mine && !acts) return null;
  const steps: AskedStep[] = [];
  const unread: Unread = [];
  const taken = new Set<number>();
  const ahead = (from: number, wanted: (piece: Piece) => boolean): Piece | null => {
    for (let i = from + 1; i < pieces.length; i++) {
      const piece = pieces[i]!;
      if (!taken.has(i) && wanted(piece)) {
        taken.add(i);
        return piece;
      }
      if (piece.is !== 'coin' && !saysWord(piece, AHEAD)) return null;
    }
    return null;
  };
  const shareOf = (piece: Piece): number | null =>
    piece.is === 'percent' ? wholeShare(piece.percent) : piece.is === 'word' ? (SHARES.get(piece.text) ?? null) : null;
  const level = (piece: Piece) => piece.is === 'number' || saysWord(piece, TO_ENTRY);
  let coin: string | null = null;
  let side: 'long' | 'short' | null = null;
  const add = (step: AskedStep, piece: Piece) => {
    if (steps.some((one) => one.do === step.do || one.do === 'flip' || step.do === 'flip')) unread.push(piece);
    else steps.push(step);
  };
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    if (taken.has(i)) continue;
    const share = shareOf(piece);
    if (piece.is === 'coin') {
      if (coin === null || coin === piece.coin) coin = piece.coin;
      else unread.push(piece);
    } else if (saysWord(piece, FLIP)) add({ do: 'flip' }, piece);
    else if (saysWord(piece, STOP)) {
      const at = ahead(i, level);
      if (at) add({ do: 'stop', at: at.is === 'number' ? at.amount : 'entry' }, piece);
      else unread.push(piece);
    } else if (saysWord(piece, BREAKEVEN)) add({ do: 'stop', at: 'entry' }, piece);
    else if (saysWord(piece, TARGET)) {
      const at = ahead(i, (one) => one.is === 'number');
      if (at?.is === 'number') add({ do: 'target', at: at.amount }, piece);
      else unread.push(piece);
    } else if (saysWord(piece, CLOSE) || saysWord(piece, REDUCE) || (mine && saysWord(piece, TRADES_OUTRIGHT))) {
      const part = ahead(i, (one) => shareOf(one) !== null);
      if (part) add({ do: 'close', percent: shareOf(part)! }, piece);
      else if (saysWord(piece, CLOSE)) add({ do: 'close', percent: 100 }, piece);
      else unread.push(piece);
    } else if (share !== null && ahead(i, (one) => saysWord(one, OFF))) add({ do: 'close', percent: share }, piece);
    else if (saysWord(piece, FUTURES_ONLY) && side === null && piece.is === 'word') side = piece.text === 'long' ? 'long' : 'short';
    else if (!saysWord(piece, STEP_FILLER) && !saysWord(piece, AND)) unread.push(piece);
  }
  if (unread.length || !steps.length || (coin === null && steps.length === 1)) return null;
  const [only] = steps;
  if (steps.length === 1 && only?.do === 'close') return lineOf({ verb: 'close', coin, percent: only.percent, unread: [] }, []);
  if (steps.length === 1 && only?.do === 'stop' && only.at !== 'entry')
    return lineOf({ verb: 'stop', coin, price: only.at, unread: [] }, []);
  return lineOf({ verb: 'steps', coin, side, steps, unread: [] }, []);
}

const VALUE_GLUE = words('to at of is on only max around about');
const FROM_ENTRY = words('away from entry the');
const OF_ACCOUNT = words('of my the equity account balance capital');

interface Taking {
  levels: Levels;
  parts: ReadLine['parts'];
  rest: Piece[];
  unread: Unread;
}

function takeLevels(pieces: readonly Piece[], long: boolean | null): Taking {
  const levels: Levels = {};
  const parts: ReadLine['parts'] = {};
  const rest: Piece[] = [];
  const unread: Unread = [];
  const pressed = pieces.some((piece) => saysWord(piece, STOP) || saysWord(piece, RISK));
  let i = 0;
  const skip = (set: ReadonlySet<string>) => {
    while (saysWord(pieces[i + 1], set)) i++;
  };
  const place = (part: AskedPart, from: Piece) => {
    parts[part] = { from: from.from, to: pieces[Math.min(i, pieces.length - 1)]!.to };
  };
  const levelAfter = (part: 'stop' | 'target', head: Piece) => {
    skip(VALUE_GLUE);
    const value = pieces[i + 1];
    if (levels[part]) unread.push(head);
    else if (value?.is === 'number') {
      i++;
      const times = part === 'target' && !value.dollars && saysWord(pieces[i + 1], words('r'));
      if (times) i++;
      if (part === 'target' && times) levels.target = { in: 'r', times: value.amount };
      else levels[part] = { in: 'price', price: value.amount };
      place(part, value);
    } else if (value?.is === 'multiple' && part === 'target') {
      i++;
      levels.target = { in: 'r', times: value.times };
      place(part, value);
    } else if (value?.is === 'percent') {
      i++;
      levels[part] = { in: 'percent', percent: value.percent };
      const [right, wrong] = (part === 'stop') === (long ?? true) ? [BELOW, ABOVE] : [ABOVE, BELOW];
      const toward = pieces[i + 1];
      if (long !== null && saysWord(toward, right)) i++;
      else if (toward && (saysWord(toward, wrong) || saysWord(toward, right))) {
        i++;
        unread.push(toward);
      }
      skip(FROM_ENTRY);
      place(part, value);
    } else levels.awaits ??= part;
  };
  const riskAfter = (head: Piece) => {
    skip(VALUE_GLUE);
    const value = pieces[i + 1];
    const before = rest.at(-1);
    if (levels.risk) return void unread.push(head);
    if (value?.is === 'number' || value?.is === 'percent') {
      i++;
      levels.risk = value.is === 'number' ? { in: 'dollars', amount: value.amount } : { in: 'share', percent: value.percent };
      skip(value.is === 'number' ? DOLLARS : OF_ACCOUNT);
      place('risk', value);
    } else if (before && pieces[i - 1] === before && (before.is === 'percent' || (before.is === 'number' && before.dollars))) {
      rest.pop();
      levels.risk = before.is === 'percent' ? { in: 'share', percent: before.percent } : { in: 'dollars', amount: before.amount };
      place('risk', before);
    } else levels.awaits ??= 'risk';
  };
  const leverageAt = (head: Piece, times: number) => {
    if (levels.leverage) return void unread.push(head);
    levels.leverage = times;
    place('leverage', head);
    skip(LEVERAGE);
  };
  for (; i < pieces.length; i++) {
    const piece = pieces[i]!;
    const next = pieces[i + 1];
    const other = pieces[i + 2];
    if (saysWord(piece, RISK)) riskAfter(piece);
    else if (saysWord(piece, STOP)) levelAfter('stop', piece);
    else if (saysWord(piece, TARGET)) levelAfter('target', piece);
    else if (piece.is === 'leverage') leverageAt(piece, piece.times);
    else if (saysWord(piece, LEVERAGE)) {
      if (next?.is === 'leverage') continue;
      const times = next?.is === 'number' ? wholeShare(next.amount) : null;
      if (next && times !== null) {
        i++;
        leverageAt(next, times);
      } else levels.awaits ??= 'leverage';
    } else if (piece.is === 'number' && saysWord(next, words('or')) && other?.is === 'number' && !levels.stop && !levels.target) {
      levels.target = { in: 'price', price: piece.amount };
      levels.stop = { in: 'price', price: other.amount };
      i += 2;
      place('stop', other);
      parts.target = { from: piece.from, to: piece.to };
    } else if (piece.is === 'percent' && next && (saysWord(next, ABOVE) || saysWord(next, BELOW)) && !levels.off) {
      levels.off = { percent: piece.percent, toward: saysWord(next, ABOVE) ? 'above' : 'below' };
      i++;
    } else if (pressed && piece.is === 'word' && piece.text === 'to' && next?.is === 'number' && !levels.target) {
      levelAfter('target', piece);
    } else if (saysWord(piece, words('at with')) && (next?.is === 'leverage' || (next?.is === 'percent' && saysWord(other, OFF_MARKET))))
      continue;
    else if (saysWord(piece, ENTRY)) {
      if (saysWord(next, words('at limit market now price'))) continue;
      rest.push({ is: 'word', text: 'at', from: piece.from, to: piece.to });
    } else if (saysWord(piece, AND) && startsLevel(next)) continue;
    else rest.push(piece);
  }
  return { levels, parts, rest, unread };
}
const OFF_MARKET = new Set([...ABOVE, ...BELOW]);
const startsLevel = (piece: Piece | undefined) =>
  piece?.is === 'leverage' || [RISK, STOP, TARGET, ENTRY, LEVERAGE].some((set) => saysWord(piece, set));

function readTrade(pieces: readonly Piece[]): ReadLine | null {
  if ([CANCEL, CLOSE, ALERT].some((set) => pieces.some((piece) => saysWord(piece, set)))) return null;
  const sideAt = pieces.findIndex((piece) => saysWord(piece, BUY) || saysWord(piece, SELL));
  const { levels, parts, rest, unread } = takeLevels(pieces, sideAt < 0 ? null : saysWord(pieces[sideAt], BUY));
  const { awaits: open, ...said } = levels;
  const awaits = open === 'stop' || open === 'target' || open === 'risk' || open === 'leverage' ? (said[open] ? undefined : open) : open;
  if (!Object.keys(levels).length) return null;
  const guards =
    sideAt > 0 &&
    saysWord(
      pieces.find((piece) => saysWord(piece, STOP) || saysWord(piece, BUY) || saysWord(piece, SELL)),
      STOP,
    );
  if (guards && !levels.risk && !levels.target && !levels.leverage) return null;
  const plain = readPlain(sideAt < 0 ? [{ is: 'word', text: 'long', from: 0, to: 0 }, ...rest] : rest);
  if (!plain || !(plain.ask.verb === 'buy' || plain.ask.verb === 'sell')) return null;
  const ask: TradeAsk = {
    ...plain.ask,
    ...said,
    venue: plain.ask.venue === 'any' ? 'futures' : plain.ask.venue,
    ...(sideAt < 0 ? { verb: 'between' as const } : {}),
    ...((awaits ?? plain.ask.awaits) ? { awaits: awaits ?? plain.ask.awaits } : {}),
  };
  const left = rest.filter((piece) => plain.unread.some((span) => span.from === piece.from));
  const settled = entryOf(ask);
  const { amount: amountAt, limit: limitAt } = plain.parts;
  const entered = settled.limit !== null && ask.limit === null ? amountAt : limitAt;
  if (sideAt < 0 && !followsPrices(settled)) return null;
  const twice = settled.risk && settled.amount ? rest.filter((piece) => saysAmount(piece, settled.amount)).slice(0, 1) : [];
  const spot = settled.venue === 'spot' ? rest.filter((piece) => saysWord(piece, words('spot'))) : [];
  return lineOf(
    settled,
    [...left, ...unread, ...twice, ...spot].sort((a, b) => a.from - b.from),
    { ...parts, ...(settled.amount && amountAt ? { amount: amountAt } : {}), ...(entered ? { limit: entered } : {}) },
  );
}

const saysAmount = (piece: Piece, amount: AskedAmount | null) =>
  amount?.in === 'share'
    ? piece.is === 'percent' || saysWord(piece, SHARE_WORDS)
    : piece.is === 'number' && piece.amount === amount?.amount;
const SHARE_WORDS = new Set(SHARES.keys());
const priceIn = (level: AskedTarget | undefined) => (level?.in === 'price' ? level.price : null);
const NEAR_PERCENT = 35n;

function entryOf(ask: TradeAsk): TradeAsk {
  if (ask.amount?.in !== 'either' || ask.limit !== null || ask.off) return ask;
  const said = ask.amount.amount;
  const levels = [priceIn(ask.stop), priceIn(ask.target)].filter((price) => price !== null);
  return levels.some((price) => isNear(said, price)) ? { ...ask, amount: null, limit: said } : ask;
}

function isNear(said: string, price: string): boolean {
  const [a, b] = [parseAmount(said), parseAmount(price)];
  const [low, high] = a < b ? [a, b] : [b, a];
  return (high - low) * 100n <= high * NEAR_PERCENT;
}

const followsPrices = ({ coin, stop, target, risk, amount, limit }: TradeAsk) =>
  coin !== null && stop?.in === 'price' && Boolean(target || risk || amount || limit);

export function namedCoin(text: string, coins: CoinWords): string | null {
  return coins.get(text.trim().toLowerCase().split(/\s+/).join(' ')) ?? null;
}

const NEAR_LETTERS = 3;
export function nearestCoin(text: string, coins: CoinWords): string | null {
  const typed = text.trim().toLowerCase();
  if (typed.length < NEAR_LETTERS) return null;
  for (const [word, coin] of coins) if (word.length >= NEAR_LETTERS && oneSlipApart(typed, word)) return coin;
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
