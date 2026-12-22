import type { VenueMarketNames } from '@intafaced/contracts/trade-venue-door';
import { marketCoin, marketName, marketVenue } from './market-name';

export interface NamedMarket {
  symbol: string;
  base: string;
  names?: VenueMarketNames | undefined;
}

const COIN_NAMES: Readonly<Record<string, string>> = {
  AAVE: 'Aave',
  ADA: 'Cardano',
  APT: 'Aptos',
  ARB: 'Arbitrum',
  ATOM: 'Cosmos',
  AVAX: 'Avalanche',
  BCH: 'Bitcoin Cash',
  BTC: 'Bitcoin',
  CRV: 'Curve',
  DOGE: 'Dogecoin',
  DOT: 'Polkadot',
  ENA: 'Ethena',
  ETC: 'Ethereum Classic',
  ETH: 'Ethereum',
  FIL: 'Filecoin',
  HBAR: 'Hedera',
  ICP: 'Internet Computer',
  INJ: 'Injective',
  JUP: 'Jupiter',
  LDO: 'Lido',
  LINK: 'Chainlink',
  LTC: 'Litecoin',
  MKR: 'Maker',
  OP: 'Optimism',
  POL: 'Polygon',
  SHIB: 'Shiba Inu',
  SOL: 'Solana',
  TAO: 'Bittensor',
  TIA: 'Celestia',
  TON: 'Toncoin',
  TRX: 'Tron',
  UNI: 'Uniswap',
  WLD: 'Worldcoin',
  XLM: 'Stellar',
  XMR: 'Monero',
  XRP: 'Ripple',
  ZEC: 'Zcash',
};
const NOT_SAID_BY_THE_VENUE: Readonly<Record<string, string>> = {
  ...COIN_NAMES,
  BRENTOIL: 'Brent oil',
  CL: 'Crude oil',
  HYPE: 'Hyperliquid',
  JP225: 'Japan 225',
  KR200: 'Korea 200',
  NATGAS: 'Natural gas',
  SP500: 'S&P 500',
  SPX: 'SPX6900',
};
export const coinNameOf = (base: string): string | null => COIN_NAMES[marketCoin(base).toUpperCase()] ?? null;
const ALSO_SAID: Readonly<Record<string, readonly string[]>> = {
  BRENTOIL: ['oil'],
  CL: ['oil'],
  NATGAS: ['gas'],
  SP500: ['s&p', 's&p500'],
};
const TOO_WIDE_FOR_A_NAME: ReadonlySet<string> = new Set([
  'crypto',
  'currency',
  'index',
  'options',
  'security',
  'service',
  'test',
  'trading',
  'usdc',
]);
const CUT_BY_THE_VENUE_AT = 10;

export const plainWord = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const lower = (text: string) => text.trim().toLowerCase().split(/\s+/).join(' ');
const startsAsAWord = (text: string) => /^\p{L}/u.test(text);

function sharedLetters(word: string, ticker: string): number {
  let row = Array.from({ length: ticker.length + 1 }, () => 0);
  for (const letter of word) {
    const next = [0];
    for (let i = 0; i < ticker.length; i += 1) next.push(letter === ticker[i] ? row[i]! + 1 : Math.max(row[i + 1]!, next[i]!));
    row = next;
  }
  return row[ticker.length]!;
}

function shortens(ticker: string, word: string): boolean {
  const [short, long] = [plainWord(ticker), plainWord(word)];
  if (long.length <= short.length || !short) return false;
  if (short.length > 2 && long.endsWith(short)) return true;
  return long[0] === short[0] && sharedLetters(long, short) >= Math.min(3, short.length - (short.length <= 2 ? 1 : 0));
}

const shownByTheVenue = (market: NamedMarket): string | null => {
  const display = market.names?.display ?? null;
  return display !== null && startsAsAWord(display) && plainWord(display) !== plainWord(marketCoin(market.base)) ? display : null;
};

export function plainName(market: NamedMarket): string | null {
  const ticker = marketCoin(market.base);
  const known = NOT_SAID_BY_THE_VENUE[ticker.toUpperCase()] ?? shownByTheVenue(market);
  if (known) return known;
  const word = market.names?.words[0] ?? '';
  return word.length < CUT_BY_THE_VENUE_AT && startsAsAWord(word) && shortens(ticker, word) ? word[0]!.toUpperCase() + word.slice(1) : null;
}

export interface SaidOf {
  tickers: readonly string[];
  names: readonly string[];
  words: readonly string[];
}

const thousandsOf = (ticker: string): string[] => (/^k[A-Z]/.test(ticker) ? [ticker.slice(1)] : []);

export function coinSaidOf(market: NamedMarket): SaidOf {
  const ticker = marketCoin(market.base);
  return { tickers: [lower(ticker)], names: [...thousandsOf(ticker), coinNameOf(market.base) ?? ''].map(lower).filter(Boolean), words: [] };
}

export function saidOf(market: NamedMarket): SaidOf {
  const ticker = marketCoin(market.base);
  const known = ticker.toUpperCase();
  const names = [...thousandsOf(ticker), NOT_SAID_BY_THE_VENUE[known] ?? '', ...(ALSO_SAID[known] ?? []), shownByTheVenue(market) ?? ''];
  return {
    tickers: [lower(ticker)],
    names: [...new Set(names.map(lower))].filter(Boolean),
    words: [...new Set((market.names?.words ?? []).filter(startsAsAWord).map(lower))],
  };
}

export function onSeveralLists(markets: readonly NamedMarket[]): ReadonlySet<string> {
  const lists = new Map<string, Set<string>>();
  for (const { symbol, base } of markets) {
    const ticker = marketCoin(base);
    lists.set(ticker, (lists.get(ticker) ?? new Set()).add(marketVenue(symbol) ?? ''));
  }
  return new Set([...lists].flatMap(([ticker, on]) => (on.size > 1 ? [ticker] : [])));
}

export function wordInALine(market: NamedMarket, all: readonly NamedMarket[]): string {
  const ticker = marketCoin(market.base);
  return ticker in NOT_SAID_BY_THE_VENUE && !onSeveralLists(all).has(ticker) ? ticker.toLowerCase() : market.symbol.toLowerCase();
}

export interface NamedKey extends NamedMarket {
  key: string;
  title?: string | null;
}

export function keyOf({ symbol, base }: NamedMarket, severalLists: ReadonlySet<string>): string {
  const ticker = marketCoin(base);
  if (!severalLists.has(ticker)) return ticker;
  const list = marketVenue(symbol);
  return list === null ? (ticker === ticker.toLowerCase() ? symbol : ticker) : `${list}:${ticker}`;
}

export interface MarketNames {
  coins: ReadonlyMap<string, string>;
  spelled: ReadonlyMap<string, string>;
  several: ReadonlyMap<string, { said: string; keys: readonly string[] }>;
}

export function namesOfMarkets(busiestFirst: readonly NamedKey[]): MarketNames {
  const meant = { tickers: new Map<string, Set<string>>(), words: new Map<string, Map<string, boolean>>() };
  const inOrder = [...new Set(busiestFirst.map(({ key }) => key))];
  const unnamed = new Map<string, Set<string>>();
  const coins = new Map<string, string>();
  const several = new Map<string, { said: string; keys: readonly string[] }>();
  for (const market of busiestFirst) {
    const { tickers, names, words } = saidOf(market);
    if (!market.names && marketVenue(market.symbol) !== null)
      unnamed.set(tickers[0]!, (unnamed.get(tickers[0]!) ?? new Set()).add(market.key));
    for (const word of [...tickers, lower(marketName(market.symbol)), ...names, ...(market.title ? [lower(market.title)] : [])])
      meant.tickers.set(word, (meant.tickers.get(word) ?? new Set()).add(market.key));
    for (const word of words) {
      const keys = meant.words.get(word) ?? new Map<string, boolean>();
      const ticker = marketCoin(market.base);
      meant.words.set(word, keys.set(market.key, shortens(ticker, word) || shortens(market.names?.display ?? '', word)));
    }
  }
  const tickerOf = new Map(busiestFirst.map(({ key, base }) => [key, lower(marketCoin(base))]));
  const everyoneNamed = (word: string, sure: Iterable<string>): string[] => {
    const named = [...(meant.words.get(word) ?? [])].flatMap(([key, isItsName]) => (isItsName ? [key] : []));
    const all = new Set([...sure, ...named]);
    for (const key of all) for (const other of unnamed.get(tickerOf.get(key) ?? '') ?? []) all.add(other);
    return inOrder.filter((key) => all.has(key));
  };
  const ask = (word: string, keys: readonly string[], said = word) => {
    coins.set(word, word);
    several.set(word, { said, keys });
  };
  for (const [word, sure] of meant.tickers) {
    const keys = everyoneNamed(word, sure);
    const [only, ...others] = keys;
    if (others.length === 0) coins.set(word, only!);
    else ask(word, keys, busiestFirst.some(({ base }) => lower(marketCoin(base)) === word) ? word.toUpperCase() : word);
  }
  const spelled = new Map(coins);
  for (const [word, markets] of meant.words) {
    if (coins.has(word) || TOO_WIDE_FOR_A_NAME.has(word)) continue;
    const keys = everyoneNamed(word, markets.keys());
    const [only, ...others] = keys;
    if (others.length === 0 && markets.get(only!)) coins.set(word, only!);
    else ask(word, keys);
  }
  for (const { symbol, key } of busiestFirst)
    for (const word of [lower(symbol), ...(key.includes(':') ? [lower(key)] : [])]) {
      coins.set(word, key);
      several.delete(word);
    }
  return { coins, spelled, several };
}

export type Match = 'ticker' | 'name' | 'starts' | 'holds' | null;

export function matchOf(
  market: NamedMarket & { quote?: string },
  typed: string,
  { also = [], said = saidOf(market) }: { also?: readonly (string | null)[]; said?: SaidOf } = {},
): Match {
  const needle = plainWord(typed);
  if (!needle) return null;
  const symbol = marketName(market.symbol);
  const tickers = [...said.tickers, symbol, market.symbol].map(plainWord);
  if (tickers.includes(needle)) return 'ticker';
  const names = [...said.names, ...said.words, ...also.map((name) => name ?? '')].map(plainWord).filter(Boolean);
  if (names.includes(needle)) return 'name';
  const every = [...tickers, ...names];
  if (every.some((text) => text.startsWith(needle)) || plainWord(`${said.tickers[0]}${market.quote ?? ''}`).startsWith(needle))
    return 'starts';
  return every.some((text) => text.includes(needle)) ? 'holds' : null;
}
