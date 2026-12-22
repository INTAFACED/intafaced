import { formatAmount, parseAmount } from '../shared/money';

export type CoinWords = ReadonlyMap<string, string>;
export interface Span {
  from: number;
  to: number;
}
export type Piece = Span &
  (
    | { is: 'word'; text: string }
    | { is: 'coin'; coin: string }
    | { is: 'number'; amount: string; dollars: boolean }
    | { is: 'percent'; percent: string }
    | { is: 'leverage'; times: number }
    | { is: 'multiple'; times: string }
  );

export const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

export const BUY = words('buy long purchase');
export const SELL = words('sell short');
export const FUTURES_ONLY = words('long short');
export const CLOSE = words('close exit flatten');
export const CANCEL = words('cancel');
export const STOP = words('stop protect stop-loss stoploss sl');
export const TRADES_OUTRIGHT = words('buy purchase sell');
export const ALERT = words('tell alert notify remind ping');
export const DOLLARS = words('usd usdc dollar dollars buck bucks worth');
export const COINS = words('coin coins token tokens');
export const ABOVE = words('above over rises rise past tops up >');
export const BELOW = words('below under drops drop falls fall dips dip down <');
export const FUTURES = words('futures perp perps perpetual perpetuals');
export const SHARES: ReadonlyMap<string, number> = new Map([
  ['half', 50],
  ['quarter', 25],
  ['all', 100],
  ['everything', 100],
  ['max', 100],
  ['whole', 100],
  ['full', 100],
]);
const POLITE = 'my me i of the a an some please to for with in on want can you now';
export const FILLER = {
  trade: words(POLITE + ' market'),
  close: words(POLITE + ' position positions trade trades long short open market'),
  stop: words(POLITE + ' put set add place move loss position trade long short it at if when hits falls drops rises price order'),
  cancel: words(POLITE + ' order orders open all every everything resting waiting limit limits'),
  alert: words(POLITE + ' when if once hits hit reaches reach gets get goes go is at it price trades touches let know crosses'),
} as const;

export const RISK = words('risk risking');
export const TARGET = words('target tp take-profit takeprofit t/p goal');
export const ENTRY = words('entry entries enter entering');
export const BREAKEVEN = words('breakeven break-even');
export const LEVERAGE = words('leverage lev');
export const IF = words('if when once unless until');
export const EXCEPT = words('except but besides excluding');
export const FLIP = words('flip reverse');
export const REDUCE = words('reduce cut trim');
export const AND = words('and then & +');
const NEW_WORDS = words('off or away equity r x entry');

const ALSO_PLAIN_WORDS: ReadonlySet<string> = new Set(
  [
    BUY,
    SELL,
    CLOSE,
    CANCEL,
    STOP,
    ALERT,
    DOLLARS,
    COINS,
    ABOVE,
    BELOW,
    FUTURES,
    SHARES.keys(),
    ...Object.values(FILLER),
    RISK,
    TARGET,
    ENTRY,
    BREAKEVEN,
    LEVERAGE,
    IF,
    EXCEPT,
    FLIP,
    REDUCE,
    AND,
    NEW_WORDS,
  ].flatMap((set) => [...set]),
);

export const isPlainWord = (word: string): boolean => ALSO_PLAIN_WORDS.has(word);

export const beginsAWord = (text: string): boolean =>
  [...ALSO_PLAIN_WORDS, 'take profit'].some((word) => word.startsWith(text.toLowerCase()) && word !== text.toLowerCase());

export const saysWord = (piece: Piece | undefined, set: ReadonlySet<string>): boolean => piece?.is === 'word' && set.has(piece.text);

const NAME_WORDS_MOST = 3;
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/;
const PLAIN = /^(\d+(\.\d+)?|\.\d+)$/;
const ZERO_SO_FAR = /^[$@]?0*\.?0*$/;
const TIMES: Readonly<Record<string, bigint>> = { k: 1_000n, m: 1_000_000n };

export function readNumber(text: string): string | null {
  const scale = TIMES[text.at(-1) ?? ''];
  const digits = scale ? text.slice(0, -1) : text;
  const bare = GROUPED.test(digits) ? digits.replaceAll(',', '') : digits;
  if (!PLAIN.test(bare)) return null;
  try {
    const value = parseAmount(bare.startsWith('.') ? '0' + bare : bare) * (scale ?? 1n);
    return value > 0n ? formatAmount(value) : null;
  } catch {
    return null;
  }
}

interface Token extends Span {
  text: string;
  ends: boolean;
}
const TWO_WORDS: Readonly<Record<string, string>> = { 'take profit': 'tp', 'break even': 'breakeven', 'stop loss': 'stop' };
const BREAK = /(?<!\d),|,(?!\d)|;/g;
const LABEL_ENDS = /(?<=[a-z])[:=](?=[\d$.])|[:=](?=\s|$)/g;

function tokensOf(text: string): Token[] {
  const plain = text.toLowerCase().replaceAll('’', "'").replace(BREAK, '\n').replace(LABEL_ENDS, ' ');
  const out: Token[] = [];
  for (const line of plain.matchAll(/[^\n]+/g)) {
    for (const found of line[0].matchAll(/@|[^\s@]+/g)) {
      const last = out.at(-1);
      const from = line.index + found.index;
      const said = found[0].length > 1 ? found[0].replace(/\.$/, '') : found[0];
      if (/^[-–—•*|]+$/.test(said) && (!last || last.ends || /^[a-z]/.test(last.text))) continue;
      const pair = last && !last.ends ? TWO_WORDS[last.text + ' ' + said] : undefined;
      if (last && pair) Object.assign(last, { text: pair, to: from + said.length });
      else out.push({ text: said, from, to: from + said.length, ends: false });
    }
    const end = out.at(-1);
    if (end) end.ends = true;
  }
  return out;
}

export function piecesOf(text: string, coins: CoinWords, plainWordsNameCoins = false): Piece[] {
  const tokens = tokensOf(text);
  const out: Piece[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!;
    const named = coinAt(tokens, at, coins, plainWordsNameCoins);
    if (named) {
      out.push({ is: 'coin', coin: named.coin, from: token.from, to: tokens[at + named.words - 1]!.to });
      at += named.words - 1;
      continue;
    }
    if (at === tokens.length - 1 && ZERO_SO_FAR.test(token.text)) continue;
    const last = out.at(-1);
    if (last?.is === 'number' && (token.text === '%' || token.text === 'percent')) {
      out[out.length - 1] = { is: 'percent', percent: last.amount, from: last.from, to: token.to };
      continue;
    }
    for (const piece of pieceOf(token.text, coins, saysWord(aim(out), TARGET))) out.push({ ...piece, from: token.from, to: token.to });
  }
  return out;
}

const GLUE = words('to at of is');
const aim = (pieces: readonly Piece[]) => (saysWord(pieces.at(-1), GLUE) ? pieces.at(-2) : pieces.at(-1));

const PAIRED = /([/-]?(usdt|usdc|usd|perp)|\.p)$/;
function coinOf(token: string, coins: CoinWords): string | null {
  const bare = token.replace(/^[$#](?=[a-z])/, '');
  const alone = bare.replace(PAIRED, '').replace(PAIRED, '');
  return coins.get(bare) ?? (alone.length > 1 ? (coins.get(alone) ?? null) : null);
}

function coinAt(
  tokens: readonly Token[],
  at: number,
  coins: CoinWords,
  plainWordsNameCoins: boolean,
): { coin: string; words: number } | null {
  for (let count = Math.min(NAME_WORDS_MOST, tokens.length - at); count > 0; count--) {
    const run = tokens.slice(at, at + count);
    if (run.slice(0, -1).some((token) => token.ends)) continue;
    const said = run.map((token) => token.text).join(' ');
    const coin = count === 1 ? coinOf(said, coins) : (coins.get(said) ?? null);
    const plain = count === 1 && ALSO_PLAIN_WORDS.has(said);
    if (coin && (!plain || (plainWordsNameCoins && at > 0 && !DOLLARS.has(said)))) return { coin, words: count };
  }
  return null;
}

type Read<P = Piece> = P extends Piece ? Omit<P, keyof Span> : never;
function pieceOf(token: string, coins: CoinWords, aimed: boolean): Read[] {
  if (token === '@') return [{ is: 'word', text: 'at' }];
  const percent = /^(\d{1,3}(?:\.\d+)?|\.\d+)%$/.exec(token)?.[1];
  const share = percent ? readNumber(percent) : null;
  if (share !== null) return [{ is: 'percent', percent: share }];
  const leverage = /^(?:x(\d{1,3})|(\d{1,3})x)$/.exec(token);
  if (leverage && Number(leverage[1] ?? leverage[2]) > 0) return [{ is: 'leverage', times: Number(leverage[1] ?? leverage[2]) }];
  const multiple = aimed ? readNumber(/^([\d.]+)r$/.exec(token)?.[1] ?? '') : null;
  if (multiple !== null) return [{ is: 'multiple', times: multiple }];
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
