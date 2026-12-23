import { formatAmount, parseAmount } from '../shared/money';
import { movableAmount, type MoveAsk, type MoveAskTab } from '../shared/move-ask';

export type AskedAmount =
  { in: 'dollars'; amount: string } | { in: 'coins'; amount: string } | { in: 'either'; amount: string } | { in: 'share'; percent: number };
export type AskedVenue = 'any' | 'futures' | 'spot';

export type SearchAsk =
  | {
      verb: 'buy' | 'sell';
      venue: AskedVenue;
      coin: string | null;
      amount: AskedAmount | null;
      limit: string | null;
      unread: readonly string[];
    }
  | { verb: 'close'; coin: string | null; percent: number; unread: readonly string[] }
  | { verb: 'stop'; coin: string | null; price: string | null; unread: readonly string[] }
  | { verb: 'cancel'; coin: string | null; side: 'buy' | 'sell' | null; unread: readonly string[] }
  | { verb: 'alert'; coin: string | null; price: string | null; crosses: 'above' | 'below' | null; unread: readonly string[] };

export type CoinWords = ReadonlyMap<string, string>;

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

const BUY = words('buy long purchase');
const SELL = words('sell short');
const FUTURES_ONLY = words('long short');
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
const POLITE = 'my me i of the a an some please to for with in on want can you now';
const FILLER = {
  trade: words(`${POLITE} market`),
  close: words(`${POLITE} position positions trade trades long short open market`),
  stop: words(`${POLITE} put set add place loss position trade long short it at if when hits falls drops rises price order`),
  cancel: words(`${POLITE} order orders open all every everything resting waiting limit limits`),
  alert: words(`${POLITE} when if once hits hit reaches reach gets get goes go is at it price trades touches let know crosses`),
} as const;

const ALSO_PLAIN_WORDS: ReadonlySet<string> = new Set(
  [BUY, SELL, CLOSE, CANCEL, STOP, ALERT, DOLLARS, COINS, ABOVE, BELOW, FUTURES, SHARES.keys(), ...Object.values(FILLER)].flatMap((set) => [
    ...set,
  ]),
);

const NAME_WORDS_MOST = 3;
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const PLAIN = /^(\d+(\.\d+)?|\.\d+)$/;
const ZERO_SO_FAR = /^[$@]?0*\.?0*$/;
const POINT_JUST_TYPED = /\d\.$/;
const TIMES: Readonly<Record<string, bigint>> = { k: 1_000n, m: 1_000_000n };

export function readNumber(text: string): string | null {
  const scale = TIMES[text.at(-1) ?? ''];
  const digits = scale ? text.slice(0, -1) : text;
  const bare = GROUPED.test(digits) ? digits.replaceAll(',', '') : digits;
  if (!PLAIN.test(bare)) return null;
  try {
    const value = parseAmount(bare.startsWith('.') ? `0${bare}` : bare) * (scale ?? 1n);
    return value > 0n ? formatAmount(value) : null;
  } catch {
    return null;
  }
}

type Piece =
  | { is: 'word'; text: string }
  | { is: 'coin'; coin: string }
  | { is: 'number'; amount: string; dollars: boolean }
  | { is: 'percent'; percent: number };

function piecesOf(text: string, coins: CoinWords, plainWordsNameCoins = false): Piece[] {
  const tokens = text.toLowerCase().replaceAll('’', "'").split(/\s+/).filter(Boolean);
  const out: Piece[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const named = coinAt(tokens, at, coins, plainWordsNameCoins);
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
): { coin: string; words: number } | null {
  for (let count = Math.min(NAME_WORDS_MOST, tokens.length - at); count > 0; count--) {
    const coin = coins.get(tokens.slice(at, at + count).join(' '));
    const plain = count === 1 && ALSO_PLAIN_WORDS.has(tokens[at]!);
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

type Verb = SearchAsk['verb'];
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

export function readAsk(text: string, coins: CoinWords): SearchAsk | null {
  const read = readPieces(piecesOf(text, coins));
  if (read?.coin !== null || !(read.verb === 'buy' || read.verb === 'sell')) return read;
  const again = readPieces(piecesOf(text, coins, true));
  return again?.verb === read.verb && again.coin !== null && again.unread.length === 0 ? again : read;
}

function readPieces(pieces: readonly Piece[]): SearchAsk | null {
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
  const trading = verb === 'buy' || verb === 'sell';
  const priced = verb === 'alert' || verb === 'stop';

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
      else if (verb === 'cancel' && (BUY.has(word) || SELL.has(word))) side = BUY.has(word) ? 'buy' : 'sell';
      else if (verb === 'alert' && (ABOVE.has(word) || BELOW.has(word))) crosses = ABOVE.has(word) ? 'above' : 'below';
      else if (!filler.has(word) && !(verb === 'stop' && STOP.has(word))) unread.push(word);
    }
  }

  switch (verb) {
    case 'cancel':
      return { verb, coin, side, unread };
    case 'close':
      return { verb, coin, percent: percent ?? 100, unread };
    case 'alert':
      return { verb, coin, price: amount?.amount ?? null, crosses, unread };
    case 'stop':
      return { verb, coin, price: amount?.amount ?? null, unread };
    case 'buy':
    case 'sell':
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
