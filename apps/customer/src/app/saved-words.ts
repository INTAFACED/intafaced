import {
  DESK_WORD,
  DESK_WORD_LINE_MAX,
  DESK_WORDS_MAX,
  type DeskSettingsValue,
  type DeskWord,
} from '@intafaced/contracts/desk-settings-preferences';
import { readLine, type SearchAsk } from './search-ask';
import { DOLLARS, FILLER, isPlainWord, piecesOf, saysWord, type CoinWords, type Piece, type Span } from './search-pieces';

export interface WordDraft {
  readonly word: string;
  readonly line: string;
  readonly was: string | null;
}
export type WordRefusal = 'shape' | 'market' | 'command' | 'saved' | 'full';
export interface Expansion {
  readonly word: string;
  readonly text: string;
  readonly refused: { readonly why: 'extra'; readonly said: string } | { readonly why: 'prices'; readonly market: string } | null;
}

interface Swapped {
  readonly coin: string | null;
  readonly markets: readonly Span[];
  readonly amount: (Span & { readonly sign: '$' | '%' | '' }) | null;
  readonly priced: boolean;
}

const isMarketWord = (word: string, coins: CoinWords) => [...coins.keys()].some((name) => name === word || name.startsWith(`${word} `));

export function wordRefusal({ word, was }: WordDraft, saved: readonly DeskWord[], coins: CoinWords): WordRefusal | null {
  if (!DESK_WORD.test(word)) return 'shape';
  if (isMarketWord(word, coins)) return 'market';
  if (isPlainWord(word)) return 'command';
  if (saved.some((one) => one.word === word && word !== was)) return 'saved';
  return was === null && saved.length >= DESK_WORDS_MAX ? 'full' : null;
}

export function lineReads(line: string, coins: CoinWords): boolean {
  const read = line.length <= DESK_WORD_LINE_MAX ? readLine(line, coins) : null;
  return read !== null && !read.unread.length && !('awaits' in read.ask && read.ask.awaits);
}

export function withWord(value: DeskSettingsValue, { word, line, was }: WordDraft): DeskSettingsValue {
  const words = value.words ?? [];
  const next = { word, line };
  return {
    ...value,
    words: words.some((one) => one.word === was) ? words.map((one) => (one.word === was ? next : one)) : [...words, next],
  };
}

export const withoutWord = (value: DeskSettingsValue, word: string): DeskSettingsValue => ({
  ...value,
  words: (value.words ?? []).filter((one) => one.word !== word),
});

const isPrice = (ask: SearchAsk): boolean => {
  if (ask.verb === 'steps') return ask.steps.some((step) => 'at' in step && step.at !== 'entry');
  if (ask.verb === 'buy' || ask.verb === 'sell' || ask.verb === 'between')
    return ask.limit !== null || ask.stop?.in === 'price' || ask.target?.in === 'price';
  return 'price' in ask && ask.price !== null;
};

function swappedIn(line: string, coins: CoinWords): Swapped | null {
  const read = readLine(line, coins);
  if (!read) return null;
  const { ask, parts } = read;
  const marketsIn = (plainWords: boolean) => piecesOf(line, coins, plainWords).flatMap((piece) => (piece.is === 'coin' ? [piece] : []));
  const plain = marketsIn(false);
  const span = parts.risk ?? parts.amount ?? null;
  const risk = 'risk' in ask ? ask.risk : undefined;
  const dollars = risk ? risk.in === 'dollars' : 'amount' in ask && ask.amount?.in === 'dollars';
  return {
    coin: ask.coin,
    markets: plain.length ? plain : marketsIn(true),
    amount: span && { ...span, sign: risk?.in === 'share' ? '%' : dollars ? '$' : '' },
    priced: isPrice(ask),
  };
}

export function changesIn(line: string, coins: CoinWords): readonly Span[] {
  const parts = swappedIn(line, coins);
  return parts ? [...(parts.priced ? [] : parts.markets), ...(parts.amount ? [parts.amount] : [])].sort((a, b) => a.from - b.from) : [];
}

const fits = (piece: Piece) => saysWord(piece, FILLER.trade) || saysWord(piece, DOLLARS);

export function expand(text: string, saved: readonly DeskWord[], coins: CoinWords): Expansion | null {
  const said = text.trim();
  const space = said.search(/\s/);
  const word = (space < 0 ? said : said.slice(0, space)).toLowerCase();
  const found = saved.find((one) => one.word === word);
  if (!found || isMarketWord(word, coins) || isPlainWord(word)) return null;
  const rest = space < 0 ? '' : said.slice(space);
  const parts = swappedIn(found.line, coins);
  if (!parts || !rest.trim()) return { word, text: found.line, refused: null };

  let market: Extract<Piece, { is: 'coin' }> | null = null;
  let amount: Extract<Piece, { is: 'number' | 'percent' }> | null = null;
  const extra: Piece[] = [];
  for (const piece of piecesOf(rest, coins)) {
    if (piece.is === 'coin' && market === null) market = piece;
    else if ((piece.is === 'number' || piece.is === 'percent') && amount === null && parts.amount) amount = piece;
    else if (!fits(piece)) extra.push(piece);
  }
  const inRest = ({ from, to }: Span) => rest.slice(from, to);
  if (extra.length) return { word, text: found.line, refused: { why: 'extra', said: extra.map(inRest).join(' ') } };
  const moves = market !== null && parts.coin !== null && market.coin !== parts.coin;
  if (moves && parts.priced)
    return { word, text: found.line, refused: { why: 'prices', market: found.line.slice(parts.markets[0]?.from, parts.markets[0]?.to) } };

  const swaps = [
    ...(market ? parts.markets.map((span) => ({ ...span, text: inRest(market) })) : []),
    ...(amount && parts.amount ? [{ ...parts.amount, text: amountIn(amount, parts.amount.sign) }] : []),
  ].sort((a, b) => b.from - a.from);
  const line = swaps.reduce((into, swap) => into.slice(0, swap.from) + swap.text + into.slice(swap.to), found.line);
  return { word, text: market && !parts.markets.length ? `${line} ${inRest(market)}` : line, refused: null };
}

function amountIn(piece: Extract<Piece, { is: 'number' | 'percent' }>, sign: '$' | '%' | ''): string {
  if (piece.is === 'percent') return `${piece.percent}%`;
  return piece.dollars || sign === '$' ? `$${piece.amount}` : `${piece.amount}${sign}`;
}
