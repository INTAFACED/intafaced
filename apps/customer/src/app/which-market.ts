import type { MarketNames } from '../data/market-names';
import { num } from '../data/figures';
import { UNKNOWN } from '../data/format';
import { parseAmount } from '../shared/money';
import type { Answer, AnswerMarket, AnswerRow, AnswerWorld } from './search-answers';
import type { AskedAmount, AskedVenue } from './search-ask';

interface NamesAMarket {
  verb: string;
  coin: string | null;
  amount?: AskedAmount | null;
  venue?: AskedVenue;
}

const ROWS_MOST = 8;
const WORDS_IN_A_NAME_MOST = 3;
const STARTS_SOMETHING: ReadonlySet<string> = new Set(['buy', 'sell', 'between', 'alert', 'wait']);
const some = (amount: string | null | undefined) => typeof amount === 'string' && parseAmount(amount) !== 0n;
const bare = (word: string) => word.toLowerCase().replace(/^[$#(]+|[),.;:!?]+$/g, '');
const PAIRED_WITH = /[/-]?(usdt|usdc|usd|perp)$/;

export const keysNamed = (coin: string, named: MarketNames | undefined): readonly string[] => named?.several.get(coin)?.keys ?? [coin];

export function settleMarket<A extends NamesAMarket>(ask: A, world: AnswerWorld): A | Answer {
  const several = ask.coin === null ? undefined : world.named?.several.get(ask.coin);
  if (!several || ask.coin === null) return ask;
  const starts = STARTS_SOMETHING.has(ask.verb) && ask.amount?.in !== 'share';
  const own = several.keys.filter((key) => (ask.verb === 'cancel' ? ordersIn(key, world) : holds(key, world)));
  if (!starts && own.length <= 1) return own[0] === undefined ? ask : { ...ask, coin: own[0] };
  const offered = (starts ? several.keys : own).filter((key) => marketFor(key, ask.venue, world) !== null);
  const [only] = offered;
  if (starts && ask.venue === 'spot' && only !== undefined && offered.length === 1) return { ...ask, coin: only };
  if (!offered.length) return ask;
  const place = (key: string) => (own.includes(key) ? 0 : key === world.here ? 1 : 2);
  const rows = [...offered]
    .sort((a, b) => place(a) - place(b))
    .slice(0, ROWS_MOST)
    .flatMap((key) => rowFor(key, { said: ask.coin!, venue: ask.venue, own }, world) ?? []);
  return { rows, note: world.t('Which market', { name: several.said }), about: null, choose: true };
}

const marketsOf = (key: string, { markets }: AnswerWorld) => markets.filter((market) => market.coin === key);

function marketFor(key: string, venue: AskedVenue | undefined, world: AnswerWorld): AnswerMarket | null {
  const mine = marketsOf(key, world);
  const perp = venue === 'spot' ? undefined : mine.find((market) => market.perp);
  return perp ?? (venue === 'futures' ? undefined : mine.find((market) => !market.perp)) ?? null;
}

function holds(key: string, world: AnswerWorld): boolean {
  const mine = marketsOf(key, world);
  return (
    (world.account.positions ?? []).some((position) => some(position.size) && mine.some((market) => market.symbol === position.symbol)) ||
    (mine.some((market) => !market.perp) && some(world.account.spotFree?.(key)))
  );
}

function ordersIn(key: string, world: AnswerWorld): boolean {
  const mine = marketsOf(key, world);
  return (world.account.orders ?? []).some((order) => mine.some((market) => market.symbol === order.symbol));
}

function rowFor(
  key: string,
  { said, venue, own }: { said: string; venue: AskedVenue | undefined; own: readonly string[] },
  world: AnswerWorld,
): AnswerRow | null {
  const market = marketFor(key, venue, world);
  const text = market && withMarket(world.typed, said, market.symbol.toLowerCase(), world.named);
  if (!market || !text) return null;
  const { t } = world;
  const { about } = market;
  const price = market.last === null ? null : num.price(market.last);
  const volume = about?.volume ? num.volume(about.volume, about.quote) : null;
  const leverage = about?.leverage ? num.exact(about.leverage) : null;
  const facts = [price ?? t('No price'), volume && t('In a day', { volume }), leverage && t('Up to leverage', { times: leverage })];
  return {
    key: `which:${market.symbol}`,
    label: about
      ? t('On list', { name: about.plain ? `${about.ticker} · ${about.plain}` : about.ticker, list: about.list })
      : market.symbol,
    hint: facts.filter(Boolean).join(' · '),
    tag: own.includes(key) ? t('Held') : key === world.here ? t('On desk') : '',
    icon: 'trade',
    act: { do: 'type', text },
    ...(about
      ? {
          offered: {
            ticker: about.ticker,
            list: about.list,
            plain: about.plain,
            price: price ?? UNKNOWN,
            volume: volume ?? UNKNOWN,
            leverage: leverage ? `${leverage}×` : UNKNOWN,
          },
        }
      : {}),
  };
}

function withMarket(typed: string, said: string, market: string, named: MarketNames | undefined): string | null {
  const words = [...typed.matchAll(/\S+/g)];
  const means = (text: string) => [text, text.replace(PAIRED_WITH, '')].some((word) => named?.coins.get(word) === said);
  for (let count = WORDS_IN_A_NAME_MOST; count > 0; count--) {
    for (let at = 0; at + count <= words.length; at++) {
      const run = words.slice(at, at + count);
      const from = run[0]!.index;
      const to = run.at(-1)!.index + run.at(-1)![0].length;
      if (means(run.map(([word]) => bare(word)).join(' '))) return typed.slice(0, from) + market + typed.slice(to);
      const joined = count === 1 ? /^([$\d.,]+k?)([a-z].*)$/i.exec(run[0]![0]) : null;
      if (joined && means(bare(joined[2]!))) return `${typed.slice(0, from)}${joined[1]} ${market}${typed.slice(to)}`;
    }
  }
  return null;
}
