import type { IconName } from '@intafaced/ui/app';
import { num } from '../data/figures';
import {
  isStopOf,
  partOf,
  stopAway,
  inTheWay,
  stopsResting,
  type EntryStopFacts,
  type ProtectionView,
  type TradeFacts,
  type VenueOrder,
  type VenuePosition,
} from '../features/trade/plain';
import type { DeskAsk } from '../shared/desk-ask';
import { formatAmount, parseAmount } from '../shared/money';
import type { AnswerCopy } from './search-answer-copy';
import type { AskedAmount, HeldSide, RiskAsk, SearchAsk } from './search-ask';
import type { ConvertAsk } from './search-convert';
import { converts } from './search-convert-answers';
import type { MarketView } from './search-markets';
import type { NewWait } from '../features/notifications';
import type { SavedLines } from './search-plan';
import {
  breakevens,
  closesAll,
  closesRest,
  flips,
  forgets,
  futuresOf,
  nearlyAt,
  notAsSaved,
  pastPrice,
  planExample,
  plans,
  saveRow,
  saves,
  tellRow,
} from './search-plan-answers';
import { waitExamples, waits } from './search-wait-answers';

/** A sentence that asks for something to be done. What asks about risk is answered in search-hurt.ts, what asks about worth in search-convert-answers.ts. */
export type ActAsk = Exclude<SearchAsk, RiskAsk | ConvertAsk>;

export interface AnswerMarket {
  symbol: string;
  name: string;
  coin: string;
  coinName: string;
  perp: boolean;
  last: string | null;
  mark?: string | null;
  lot: string;
  /** The steps its prices move in. */
  step?: { readonly tickSize: string; readonly priceSignificantFigures?: number | null };
  desk: string;
}

export interface OwnAccount {
  connected: boolean;
  owner: string | null;
  positions: readonly VenuePosition[] | null;
  orders: readonly VenueOrder[] | null;
  /** The stops and targets placed here. Null until they are read. */
  exits?: readonly ProtectionView[] | null;
  spotFree: ((coin: string) => string | null) | null;
  hidden: boolean;
}

export type SpotDraft = { asset: string; symbol: string; side: 'buy' | 'sell'; amount: string; inCoin: boolean };
export type AnswerAct =
  | { do: 'desk'; ask: DeskAsk; desk: string }
  | { do: 'spot'; draft: SpotDraft }
  | { do: 'type'; text: string }
  | { do: 'open'; href: string }
  | { do: 'wait'; wait: NewWait }
  | { do: 'save'; name: string; line: string }
  | { do: 'forget'; name: string }
  | { do: 'copy'; text: string }
  | { do: 'more' };

export interface AnswerRow {
  key: string;
  label: string;
  hint: string;
  tag: string;
  icon: IconName;
  act: AnswerAct;
  value?: { text: string; trend: 'gain' | 'loss' | 'flat' };
  /** Its hint holds amounts somebody acts on, so it is shown whole and never cut off. */
  whole?: true;
  /** One of the answers to what is asked, so it stands beside the others even when it only writes the line out. */
  choice?: true;
}
export interface Answer {
  rows: AnswerRow[];
  note: string | null;
  choose: boolean;
  /** Something it needs is still on its way. Until then no other row may take its place under the Enter key. */
  reads?: true;
}

/** A row that answers the line, and not one that only suggests another. */
export const isMeant = ({ act, choice }: AnswerRow): boolean => act.do !== 'type' || choice === true;
/** The row that Enter takes: the first one that does what the line says. A suggestion says something else, so only a person picks it. */
export const enterTakes = ({ rows, choose }: Answer): AnswerRow | null => (choose ? null : (rows.find(isMeant) ?? null));

export interface AnswerWorld {
  markets: readonly AnswerMarket[];
  account: OwnAccount;
  onFutures: boolean;
  spotForm: boolean;
  typed: string;
  signedIn: boolean;
  /** Set while the answer is about later: the price an order waits for. */
  waitsFor?: string;
  top: readonly string[];
  here: string | null;
  near: (word: string) => string | null;
  /** What the ticket would size an order with in this market. Null when it could not be read. */
  facts?: (symbol: string) => TradeFacts | 'reading' | null;
  /** Where a stop at the entry with its fees would stand. Null when it could not be read. */
  entryStop?: (position: VenuePosition) => EntryStopFacts | 'reading' | null;
  saved?: SavedLines;
  /** A coin's dollar markets, the one its price is shown from first. */
  pricesOf?: (coin: string) => readonly MarketView[];
  now?: number;
  t: AnswerCopy;
}

const ONE = 10n ** 18n;
const HIDDEN = '••••';
const SMALLEST_DOLLAR_ORDER = ONE;
const EXAMPLE_DOLLARS = '$50';

const answer = (rows: AnswerRow[], note: string | null = null, choose = false): Answer => ({ rows, note, choose });
const isLive = (o: VenueOrder) => (o.status === 'open' || o.status === 'partially_filled') && o.venueClientOrderId !== null;
const held = (p: VenuePosition) => parseAmount(p.size) > 0n;
/** Only an order that closes a position somebody holds protects one. While the positions aren't read it may, and then it is said. */
const protects = (order: VenueOrder, { positions }: OwnAccount) =>
  (order.reduceOnly || Boolean(order.trigger)) &&
  (positions === null || positions.some((p) => held(p) && p.symbol === order.symbol && (p.side === 'long') === (order.side === 'sell')));

const coinOfMarket = (markets: readonly AnswerMarket[], symbol: string) => markets.find((m) => m.symbol === symbol) ?? null;

const onScreen = (ask: ActAsk, here: string | null): ActAsk =>
  ask.verb === 'alert' && ask.coin === null && ask.price !== null && !ask.unread.length ? { ...ask, coin: here } : ask;

export function answerAsk(typed: ActAsk | ConvertAsk, world: AnswerWorld): Answer {
  if (typed.verb === 'convert') return converts(typed, world);
  const { t } = world;
  const ask = onScreen(typed, world.here);
  const said = ask.unread.join(' ');
  const coinName = ask.coin ? (world.markets.find((m) => m.coin === ask.coin)?.coinName ?? ask.coin) : null;
  if (ask.verb === 'save') return saves(ask, world);
  if (
    said &&
    ask.coin === null &&
    !(ask.verb === 'closeRest' && ask.except.length) &&
    !TURNS.test(said) &&
    !(ask.verb === 'closeRest' || ask.verb === 'cancel' || ask.verb === 'close' || ask.verb === 'stop' ? /\d/.test(said) : false)
  )
    return answer(examples(ask, world), t('No such coin', { words: said }));
  if (said && ask.verb === 'close') {
    const at = AT_A_PRICE.exec(said)?.[1];
    if (at) return answer(closesThen(ask, at, world), t(ask.amount ? 'Wait takes part' : 'Close at price', { price: num.price(at) }));
    if (ORDERS_SAID.test(said) && ask.percent === 100 && !ask.side) return ordersOrPosition(ask, coinName, world);
  }
  if (said) return answer(examples(ask, world), t(/^[\d.,]*[.,][\d.,]*$/.test(said) ? 'Number not read' : 'Not read', { words: said }));
  switch (ask.verb) {
    case 'buy':
    case 'sell':
      return ask.coin && coinName ? trades({ ...ask, coin: ask.coin }, coinName, world) : answer(examples(ask, world), t('Which coin'));
    case 'close':
      return ask.every && !world.waitsFor ? closesAll(closes(ask, null, world), world, cancelRow) : closes(ask, coinName, world);
    case 'stop':
      return stops(ask, coinName, world);
    case 'cancel':
      return cancels(ask, coinName, world);
    case 'alert':
      return ask.coin && coinName ? alerts({ ...ask, coin: ask.coin }, coinName, world) : answer(examples(ask, world), t('Which coin'));
    case 'wait':
      return waits(ask, world, answerAsk);
    case 'plan': {
      const planned = plans(ask, coinName, world);
      const works = planned.rows.length === 1 && planned.rows[0]!.act.do === 'desk';
      return works && ![...(world.saved?.values() ?? [])].includes(world.typed)
        ? { ...planned, rows: [...planned.rows, saveRow(world)] }
        : planned;
    }
    case 'breakeven':
      return breakevens(ask, coinName, world);
    case 'flip':
      return flips(ask, coinName, world);
    case 'closeRest':
      return closesRest(ask, world, cancelRow);
    case 'forget':
      return forgets(ask, world);
    case 'saved':
      return notAsSaved(ask, world);
    default:
      return ask satisfies never;
  }
}

const typeRow = (text: string, label: string, t: AnswerCopy, icon: IconName = 'arrow'): AnswerRow => ({
  key: `try:${text}`,
  label,
  hint: '',
  tag: t('Try'),
  icon,
  act: { do: 'type', text },
});

function pickCoin(ask: Extract<SearchAsk, { verb: 'buy' | 'sell' | 'alert' }>, { markets, top, t }: AnswerWorld): AnswerRow[] {
  const { verb } = ask;
  return top.flatMap((coin) => {
    const name = markets.find((m) => m.coin === coin)?.coinName;
    if (!name) return [];
    const word = coin.toLowerCase();
    if (ask.verb === 'alert') return typeRow(`tell me when ${word} hits ${ask.price ?? ''}`, t('Alert open', { coin: name }), t, 'bell');
    return typeRow(`${verb} ${word} `, t(verb === 'buy' ? 'Buy open' : 'Sell open', { coin: name }), t, 'trade');
  });
}

function corrected({ typed, near }: AnswerWorld): string | null {
  let changed = false;
  const words = typed.split(/\s+/).map((word) => {
    const coin = near(word);
    if (coin) changed = true;
    return coin ? coin.toLowerCase() : word;
  });
  return changed ? words.join(' ') : null;
}

/** "Close eth at 1600", "close half my btc limit 1600". */
const AT_A_PRICE = /^(?:at|limit|limit at) ([\d.]+)$/;
const ORDERS_SAID = /^(?:(?:limit|resting|waiting) )*orders?$/;
/** These turn a line around, so a sentence without them is the opposite of what was typed. */
const TURNS = /\b(?:not|never|no|don't|dont|except|but|besides|without|excluding|apart|other|minus|unless)\b/;

/** What a close at a price can be here: one that waits for the price, and asks then. */
function closesThen(ask: Extract<ActAsk, { verb: 'close' }>, price: string, { here, t }: AnswerWorld): AnswerRow[] {
  const coin = (ask.coin ?? here)?.toLowerCase();
  if (!coin || ask.percent === null) return [];
  const part = ask.percent === 100 ? '' : ask.percent === 50 ? 'half my ' : `${ask.percent}% of my `;
  const text = `close ${part}${coin}${ask.side ? ` ${ask.side}` : ''} when it hits ${price}`;
  return [typeRow(text, text, t)];
}

/** "Close my btc orders": the orders are meant, or the position. */
function ordersOrPosition(ask: Extract<ActAsk, { verb: 'close' }>, coinName: string | null, world: AnswerWorld): Answer {
  const limits = ask.unread.includes('limit') ? { limits: true as const } : {};
  const orders = cancels({ verb: 'cancel', coin: ask.coin, side: null, ...limits, unread: [] }, coinName, world);
  const position = ask.coin === null ? [] : closes({ ...ask, unread: [] }, coinName, world).rows;
  const rows = [...orders.rows.slice(0, 1), ...position];
  return rows.length ? answer(rows, world.t('Orders or position'), true) : orders;
}

function examples(ask: ActAsk, world: AnswerWorld): AnswerRow[] {
  const { markets, t, top } = world;
  if (TURNS.test(ask.unread.join(' ').replaceAll('’', "'"))) return [];
  const meant = corrected(world);
  if (meant) return [typeRow(meant, meant, t)];
  if (ask.verb === 'wait') return waitExamples(ask, world);
  if (ask.verb === 'plan') return planExample(ask.coin ?? top[0] ?? 'BTC', ask.side, t);
  if (ask.verb === 'save' || ask.verb === 'forget' || ask.verb === 'saved') return [];
  if (ask.coin === null && !ask.unread.length && (ask.verb === 'buy' || ask.verb === 'sell' || ask.verb === 'alert'))
    return pickCoin(ask, world);
  const coin = (ask.coin ?? (ask.verb === 'closeRest' ? ask.except[0] : null) ?? top[0] ?? 'BTC').toLowerCase();
  const last = markets.find((m) => m.coin.toLowerCase() === coin)?.last;
  const text = {
    buy: `buy ${coin} ${EXAMPLE_DOLLARS}`,
    sell: `sell half my ${coin}`,
    close: `close ${coin}`,
    cancel: `cancel my ${coin} orders`,
    stop: `put a stop on my ${coin} at `,
    breakeven: `${coin} half off, stop to entry`,
    flip: `flip ${coin}`,
    closeRest: `close everything except ${coin}`,
    alert: last ? `tell me when ${coin} hits ${formatAmount(parseAmount(last))}` : `tell me when ${coin} hits `,
  }[ask.verb];
  return [typeRow(text, text, t)];
}

const partWord = (percent: number, t: AnswerCopy) => (percent === 50 ? t('half') : t('percent', { percent: String(percent) }));
const times = (a: string, b: string) => formatAmount((parseAmount(a) * parseAmount(b)) / ONE);
const coinsFor = (dollars: string, market: AnswerMarket): string | null => {
  if (market.last === null || parseAmount(market.last) <= 0n) return null;
  const raw = (parseAmount(dollars) * ONE) / parseAmount(market.last);
  const lot = parseAmount(market.lot);
  return formatAmount(lot > 0n ? (raw / lot) * lot : raw);
};

type TradeAsk = Extract<SearchAsk, { verb: 'buy' | 'sell' }> & { coin: string };

function readingsOf(amount: AskedAmount | null): ({ in: 'dollars' | 'coins'; amount: string } | null)[] {
  if (amount === null || amount.in === 'share') return [null];
  if (amount.in !== 'either') return [{ in: amount.in, amount: amount.amount }];
  const coins = { in: 'coins' as const, amount: amount.amount };
  return parseAmount(amount.amount) < SMALLEST_DOLLAR_ORDER ? [coins] : [{ in: 'dollars', amount: amount.amount }, coins];
}

function trades(ask: TradeAsk, coinName: string, world: AnswerWorld): Answer {
  const { t, markets, spotForm, onFutures } = world;
  const mine = markets.filter((m) => m.coin === ask.coin);
  const futuresHere = ask.venue === 'spot' ? [] : futuresOf(ask.coin, markets);
  const perp = futuresHere[0];
  const spotMarket = ask.venue === 'futures' ? undefined : mine.find((m) => !m.perp);
  if (!perp && !spotMarket)
    return answer(
      [],
      t(ask.venue === 'spot' ? 'Not on spot' : ask.venue === 'futures' ? 'Not on futures' : 'Not traded', { coin: coinName }),
    );
  if (ask.amount?.in === 'share' && ask.limit !== null) return answer(examples(ask, world), t('Not read', { words: `at ${ask.limit}` }));
  if (ask.amount?.in === 'share')
    return ask.verb === 'sell' ? sellsPart(ask, ask.amount.percent, coinName, world) : answer(examples(ask, world), t('Say how much'));
  const readings = readingsOf(ask.amount);
  const futures = futuresHere.flatMap((one) => readings.map((reading) => futuresRow(ask, reading, one, world)));
  if (futuresHere.length > 1)
    return answer(
      futures.map((row) => ({ ...row, key: `${row.key}:${row.hint}` })),
      t('Which market'),
      true,
    );
  if (perp && ask.limit !== null && isPastLimit(ask, perp))
    return chosenOf([...futures, tellRow(ask.coin, coinName, ask.limit, t)], readings.length, t);
  if (spotMarket && ask.limit !== null) {
    if (futures.length) return chosenOf(futures, readings.length, t);
    return answer(
      [
        {
          key: 'spot-desk',
          label: t('Spot desk', { coin: coinName }),
          hint: spotMarket.name,
          tag: t('Spot'),
          icon: 'trade',
          act: { do: 'open', href: spotMarket.desk },
        },
      ],
      t('Spot limit'),
    );
  }
  const free = spotMarket ? (world.account.spotFree?.(ask.coin) ?? null) : null;
  const canSpot = spotMarket && spotForm && (ask.verb === 'buy' || (free !== null && parseAmount(free) > 0n));
  const spot = canSpot ? readings.map((reading) => spotRow(ask, reading, spotMarket, t)) : [];
  if (!futures.length && !spot.length) {
    if (spotMarket && ask.verb === 'buy')
      return answer([
        {
          key: 'spot-desk',
          label: t('Spot desk', { coin: coinName }),
          hint: spotMarket.name,
          tag: t('Spot'),
          icon: 'trade',
          act: { do: 'open', href: spotMarket.desk },
        },
      ]);
    return answer([], t('Nothing to sell', { coin: coinName }));
  }
  return chosenOf(onFutures || ask.venue === 'futures' ? [...futures, ...spot] : [...spot, ...futures], readings.length, t);
}

const chosenOf = (rows: AnswerRow[], readings: number, t: AnswerCopy): Answer =>
  readings > 1 ? answer(rows, t('Which reading'), true) : answer(rows);

function tradeLabel(
  verb: 'buy' | 'sell',
  reading: { in: 'dollars' | 'coins'; amount: string } | null,
  market: AnswerMarket,
  t: AnswerCopy,
): string {
  if (reading === null) return t(verb === 'buy' ? 'Buy open' : 'Sell open', { coin: market.coinName });
  return reading.in === 'dollars'
    ? t(verb === 'buy' ? 'Buy dollars' : 'Sell dollars', { dollars: num.moneyExact(reading.amount), coin: market.coinName })
    : t(verb === 'buy' ? 'Buy coins' : 'Sell coins', { amount: num.exact(reading.amount), symbol: market.coin });
}

function worthOf(reading: { in: 'dollars' | 'coins'; amount: string }, market: AnswerMarket, t: AnswerCopy, at = market.last): string {
  const priced = { ...market, last: at };
  if (reading.in === 'coins') return at === null ? t('No price') : t('About dollars', { dollars: num.money(times(reading.amount, at)) });
  const coins = coinsFor(reading.amount, priced);
  return coins === null ? t('No price') : t('About coins', { amount: num.exact(coins), symbol: market.coin });
}

const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');
const isPastLimit = ({ verb, limit }: TradeAsk, { last }: AnswerMarket): boolean =>
  limit !== null && last !== null && pastPrice(verb, limit, last);

function futuresRow(
  ask: TradeAsk,
  reading: { in: 'dollars' | 'coins'; amount: string } | null,
  market: AnswerMarket,
  { t, account }: AnswerWorld,
): AnswerRow {
  const limit = ask.limit ? num.price(ask.limit) : '';
  const at = !ask.limit
    ? t('At market', { market: market.name })
    : isPastLimit(ask, market)
      ? line(market.name, t(ask.verb === 'buy' ? 'Limit now buy' : 'Limit now sell', { now: num.price(market.last), price: limit }))
      : t('At limit', { market: market.name, price: limit });
  const position = account.positions?.find((p) => p.symbol === market.symbol && held(p));
  const size =
    reading === null
      ? null
      : reading.in === 'coins'
        ? reading.amount
        : coinsFor(reading.amount, { ...market, last: ask.limit ?? market.last });
  return {
    key: `futures:${ask.verb}:${reading?.in ?? 'open'}`,
    label: tradeLabel(ask.verb, reading, market, t),
    hint:
      reading === null
        ? t('Choose amount', { market: market.name })
        : line(
            ask.limit ? at : null,
            worthOf(reading, market, t, ask.limit ?? market.last),
            position && size && !account.hidden ? afterTrade(position, ask.verb, size, market, t) : null,
            ask.limit ? null : at,
          ),
    tag: t('Futures'),
    icon: 'trade',
    act: {
      do: 'desk',
      desk: market.desk,
      ask: {
        kind: 'order',
        symbol: market.symbol,
        side: ask.verb,
        ...(reading?.in === 'coins' ? { size: reading.amount } : {}),
        ...(reading?.in === 'dollars' ? { value: reading.amount } : {}),
        ...(ask.limit ? { price: ask.limit } : {}),
      },
    },
  };
}

function afterTrade(position: VenuePosition, verb: 'buy' | 'sell', size: string, market: AnswerMarket, t: AnswerCopy): string {
  const side = t(position.side);
  if ((position.side === 'long') === (verb === 'buy')) return t('After added', { side });
  const left = parseAmount(position.size) - parseAmount(size);
  if (left === 0n) return t('After flat', { side });
  const amount = num.exact(formatAmount(left < 0n ? -left : left));
  return left > 0n
    ? t('After left', { amount, symbol: market.coin, side })
    : t('After turned', { amount, symbol: market.coin, side, other: t(position.side === 'long' ? 'short' : 'long') });
}

function spotRow(
  ask: TradeAsk,
  reading: { in: 'dollars' | 'coins'; amount: string } | null,
  market: AnswerMarket,
  t: AnswerCopy,
): AnswerRow {
  const sellsDollars = ask.verb === 'sell' && reading?.in === 'dollars' ? coinsFor(reading.amount, market) : null;
  const draft: SpotDraft = {
    asset: market.coin,
    symbol: market.symbol,
    side: ask.verb,
    amount: reading === null ? '' : ask.verb === 'sell' && reading.in === 'dollars' ? (sellsDollars ?? '') : reading.amount,
    inCoin: reading?.in === 'coins' || sellsDollars !== null,
  };
  return {
    key: `spot:${ask.verb}:${reading?.in ?? 'open'}`,
    label: tradeLabel(ask.verb, reading, market, t),
    hint:
      reading === null
        ? t('Choose amount spot', { market: market.name })
        : line(worthOf(reading, market, t), t('At market', { market: market.name })),
    tag: t('Spot'),
    icon: ask.verb === 'buy' ? 'deposit' : 'withdraw',
    act: { do: 'spot', draft },
  };
}

function sellsPart(ask: TradeAsk, percent: number, coinName: string, world: AnswerWorld): Answer {
  const { t, account, markets, spotForm, onFutures } = world;
  const rows: AnswerRow[] = [];
  const positions =
    ask.venue === 'spot' ? [] : (account.positions ?? []).filter((p) => held(p) && coinOfMarket(markets, p.symbol)?.coin === ask.coin);
  const long = positions.find((p) => p.side === 'long');
  const close = long ? closeRow(long, percent, world) : null;
  if (close) rows.push(close);
  const spotMarket = ask.venue === 'futures' ? undefined : markets.find((m) => !m.perp && m.coin === ask.coin);
  const free = spotMarket ? (account.spotFree?.(ask.coin) ?? null) : null;
  if (spotMarket && spotForm && free !== null && parseAmount(free) > 0n) {
    const amount = partOf(free, percent, spotMarket.lot);
    if (parseAmount(amount) > 0n)
      rows.push({
        key: 'spot:sell:part',
        label:
          percent === 100 ? t('Sell all spot', { coin: coinName }) : t('Sell part spot', { part: partWord(percent, t), coin: coinName }),
        hint: line(account.hidden ? HIDDEN : `${num.exact(amount)} ${ask.coin}`, t('At market', { market: spotMarket.name })),
        tag: t('Spot'),
        icon: 'withdraw',
        act: { do: 'spot', draft: { asset: ask.coin, symbol: spotMarket.symbol, side: 'sell', amount, inCoin: true } },
      });
  }
  if (rows.length > 1) return answer(onFutures ? rows : [...rows].reverse(), t('Which order'), true);
  if (rows.length) return answer(rows);
  const short = positions.find((p) => p.side === 'short');
  const buyBack = short ? closeRow(short, percent, world) : null;
  if (buyBack) return answer([buyBack], t('Is short', { coin: coinName }), true);
  if (long || (free !== null && parseAmount(free) > 0n)) return answer([], t('Too small', { coin: coinName }));
  return answer(
    [],
    account.connected ? t(account.positions === null ? 'Positions wait' : 'Nothing to sell', { coin: coinName }) : t('No wallet'),
  );
}

/** `part`: a percent, or an amount in coins. */
export function closeRow(
  position: VenuePosition,
  part: number | { coins: string },
  { markets, account, t }: AnswerWorld,
): AnswerRow | null {
  const market = coinOfMarket(markets, position.symbol);
  if (!market) return null;
  const coins = typeof part === 'number' ? null : part.coins;
  const percent = typeof part === 'number' ? part : null;
  const whole = percent === 100 || (coins !== null && parseAmount(coins) === parseAmount(position.size));
  const size = whole ? position.size : percent !== null ? partOf(position.size, percent, market.lot) : partOf(coins!, 100, market.lot);
  if (parseAmount(size) <= 0n) return null;
  const words = { coin: market.coinName, side: t(position.side) };
  const amount = account.hidden ? HIDDEN : num.exact(size);
  return {
    key: `close:${position.symbol}:${percent ?? coins}`,
    label: whole ? t('Close whole', words) : t('Close part', { ...words, part: percent === null ? num.exact(size) : partWord(percent, t) }),
    hint: line(t(position.side === 'long' ? 'Close hint sell' : 'Close hint buy', { amount, symbol: market.coin })),
    tag: t('Position'),
    icon: 'scale',
    act: {
      do: 'desk',
      desk: market.desk,
      ask: { kind: 'close', symbol: position.symbol, side: position.side, ...(percent === null ? { size: coins! } : { percent }) },
    },
  };
}

/** Prices of the stops on a position that were placed somewhere else, so that they can't be moved from here. */
export const stopsElsewhere = (position: VenuePosition, { orders, exits }: OwnAccount): readonly string[] =>
  orders && exits
    ? stopsResting(position, orders, exits)
        .elsewhere.filter((one) => inTheWay(one))
        .map(({ price }) => price)
    : [];

/** One way to take the figure of a stop. `as`: it can be a price or a distance, and which of the two it is here. */
interface StopRead {
  readonly price: string | null;
  readonly as?: 'Plan is price' | 'Plan is distance' | 'Stop from now';
}
const crossed = ({ side, markPrice }: VenuePosition, price: string | null): boolean =>
  price !== null && (side === 'long' ? parseAmount(price) >= parseAmount(markPrice) : parseAmount(price) <= parseAmount(markPrice));

/** “stop eth 20” with the price at 2,000: asked about as in a new trade. A distance the price has passed already is measured from the price. */
function stopReads(position: VenuePosition, price: string | null, { markets, waitsFor }: AnswerWorld): readonly StopRead[] {
  if (price === null || nearlyAt(price, position.markPrice)) return [{ price }];
  const step = coinOfMarket(markets, position.symbol)?.step;
  const away = (from: string) => step && stopAway(position.side === 'long' ? 'buy' : 'sell', from, price, step);
  const fromEntry = away(position.entryPrice);
  const fromNow = waitsFor ? null : away(position.markPrice);
  const distance: StopRead | null =
    fromEntry && !crossed(position, fromEntry)
      ? { price: fromEntry, as: 'Plan is distance' }
      : fromNow
        ? { price: fromNow, as: 'Stop from now' }
        : null;
  return [{ price, as: 'Plan is price' }, ...(distance ? [distance] : [])];
}

function stopRow(position: VenuePosition, { price, as }: StopRead, typed: string | null, world: AnswerWorld): AnswerRow | null {
  const { markets, account, t } = world;
  const market = coinOfMarket(markets, position.symbol);
  if (!market) return null;
  const long = position.side === 'long';
  const words = { coin: market.coinName, side: t(position.side) };
  const size = { amount: account.hidden ? HIDDEN : num.exact(position.size), symbol: market.coin };
  const resting = (account.orders ?? []).filter((o) => isStopOf(position, o)).map((o) => o.trigger!.price);
  const ours = account.exits ? stopsResting(position, account.orders ?? [], account.exits).ours : null;
  const old = price === null ? [] : (ours?.flatMap((p) => p.triggerPrice ?? p.currentTrigger ?? []) ?? resting).map((at) => num.price(at));
  const moves = old.length > 0;
  return {
    key: `stop:${position.symbol}${as ? `:${as}` : ''}`,
    label: price === null ? t('Stop open', words) : t(moves ? 'Stop moves' : 'Stop at', { ...words, price: num.price(price) }),
    hint:
      price === null
        ? t('Stop form')
        : line(
            t(long ? 'Stop sells' : 'Stop buys', size),
            as ? t(as, { typed: num.exact(typed) }) : null,
            moves ? t('Stop goes', { count: old.length, prices: old.join(', ') }) : null,
          ),
    ...(as ? { whole: true as const } : {}),
    tag: t('Position'),
    icon: 'shield',
    act: {
      do: 'desk',
      desk: market.desk,
      ask: { kind: 'stop', symbol: position.symbol, side: position.side, ...(price === null ? {} : { price }) },
    },
  };
}

export const stopElsewhere = (prices: readonly string[], t: AnswerCopy) =>
  t('Stop elsewhere', { count: prices.length, prices: prices.map(num.price).join(', ') });

function stops(ask: Extract<SearchAsk, { verb: 'stop' }>, coinName: string | null, world: AnswerWorld): Answer {
  const { t, here, markets } = world;
  const { coin, price } = ask;
  const every = heldIn(ask, coinName, world);
  if ('note' in every) return every;
  const inView = coin === null && price !== null ? every.filter((p) => coinOfMarket(markets, p.symbol)?.coin === here) : [];
  const held = inView.length ? inView : every;
  const able = held.flatMap((p) => stopReads(p, price, world).flatMap((read) => (crossed(p, read.price) ? [] : { p, read })));
  const [first] = held;
  if (!able.length && first)
    return answer(
      [],
      t(
        first.side === 'long'
          ? world.waitsFor
            ? 'Stop above then'
            : 'Stop above now'
          : world.waitsFor
            ? 'Stop below then'
            : 'Stop below now',
        {
          price: num.price(first.markPrice),
        },
      ),
    );
  const elsewhere = price === null ? [] : [...new Set(able.map(({ p }) => p))].flatMap((p) => stopsElsewhere(p, world.account));
  const movable = elsewhere.length ? able.filter(({ p }) => !stopsElsewhere(p, world.account).length) : able;
  if (!movable.length) return answer([], stopElsewhere(elsewhere, t));
  const rows = movable.flatMap(({ p, read }) => stopRow(p, read, price, world) ?? []);
  if (movable.some(({ read }) => read.as)) return answer(rows, t('Plan stop unclear', { typed: num.exact(price) }), true);
  return rows.length > 1 ? answer(rows, t('Each review'), true) : answer(rows);
}

/** The positions a line is about: those of its coin, and of its side when it names one. */
function heldIn(
  { coin, side }: { coin: string | null; side?: HeldSide },
  coinName: string | null,
  { t, account, markets }: AnswerWorld,
): VenuePosition[] | Answer {
  if (!account.connected) return answer([], t('No wallet'));
  if (account.positions === null) return answer([], t('Positions wait'));
  const mine = account.positions.filter((p) => held(p) && (coin === null || coinOfMarket(markets, p.symbol)?.coin === coin));
  const wanted = side ? mine.filter((p) => p.side === side) : mine;
  if (wanted.length) return wanted;
  if (side && mine.length)
    return answer(
      [],
      coinName
        ? t('Other side held', { coin: coinName, side: t(side), held: t(side === 'long' ? 'short' : 'long') })
        : t('No such side', { side: t(side) }),
    );
  return answer([], coinName ? t('No position', { coin: coinName }) : t('No positions'));
}

function closes(ask: Extract<SearchAsk, { verb: 'close' }>, coinName: string | null, world: AnswerWorld): Answer {
  const { t, account } = world;
  const { percent, amount } = ask;
  if (amount && world.waitsFor) return answer([], t('Wait takes part'));
  const mine = heldIn(ask, coinName, world);
  if ('note' in mine) return mine;
  const wanted = amount ? mine.filter((p) => parseAmount(p.size) >= parseAmount(amount)) : mine;
  if (amount && !wanted.length) {
    const most = mine.reduce((a, b) => (parseAmount(b.size) > parseAmount(a.size) ? b : a));
    const words = { coin: coinName ?? '', side: t(most.side), held: account.hidden ? HIDDEN : num.exact(most.size) };
    return answer(examples(ask, world), t('Close too much', words));
  }
  const rows = wanted.flatMap((p) => closeRow(p, percent ?? { coins: amount }, world) ?? []);
  if (!rows.length) return answer([], t('Too small', { coin: coinName ?? '' }));
  return rows.length > 1 ? answer(rows, t('Each review'), true) : answer(rows);
}

export function cancelRow(order: VenueOrder, { markets, t, account }: AnswerWorld): AnswerRow | null {
  const market = coinOfMarket(markets, order.symbol);
  if (!market || !order.venueClientOrderId) return null;
  return {
    key: `cancel:${order.venueClientOrderId}`,
    label: t(order.side === 'buy' ? 'Cancel one buy' : 'Cancel one sell', {
      amount: account.hidden ? HIDDEN : num.exact(order.remaining),
      symbol: market.coin,
    }),
    hint: line(
      t('Order at', { price: num.price(order.trigger?.price ?? order.price) }),
      market.name,
      protects(order, account) ? t('Protects this') : null,
    ),
    tag: t('Order'),
    icon: 'close',
    act: { do: 'desk', desk: market.desk, ask: { kind: 'cancel', name: market.coin, ids: [order.venueClientOrderId] } },
  };
}

function cancels({ coin, side, limits, one }: Extract<SearchAsk, { verb: 'cancel' }>, coinName: string | null, world: AnswerWorld): Answer {
  const { t, account, markets } = world;
  if (!account.connected) return answer([], t('No wallet'));
  if (account.orders === null) return answer([], t('Orders wait'));
  const wanted = account.orders.filter(
    (o) =>
      isLive(o) &&
      (coin === null || coinOfMarket(markets, o.symbol)?.coin === coin) &&
      (side === null || o.side === side) &&
      !(limits && o.trigger),
  );
  const single = wanted.flatMap((o) => cancelRow(o, world) ?? []);
  if (!single.length && limits) return answer([], t('No limit orders'));
  if (!single.length) return answer([], coinName ? t('No coin orders', { coin: coinName }) : t('No orders'));
  if (single.length === 1) return answer(single);
  const guards = wanted.filter((order) => protects(order, account)).length;
  const desk = wanted.map((o) => coinOfMarket(markets, o.symbol)?.desk).find(Boolean) ?? '';
  const every: AnswerRow = {
    key: `cancel:all:${coin ?? ''}:${side ?? ''}`,
    label: coinName ? t('Cancel count', { count: wanted.length, coin: coinName }) : t('Cancel count all', { count: wanted.length }),
    hint: guards ? t('Protects count', { count: guards }) : '',
    tag: t('Order'),
    icon: 'close',
    act: {
      do: 'desk',
      desk,
      ask: { kind: 'cancel', name: coin ? t('Orders of coin', { coin }) : t('All orders'), ids: wanted.map((o) => o.venueClientOrderId!) },
    },
  };
  return one ? answer([every, ...single], t('Which order'), true) : answer([every, ...single]);
}

/** The price an alert or a waiting order is judged on. */
export const watchedPrice = (market: AnswerMarket): string | null => market.mark ?? market.last;

function alertRow(market: AnswerMarket, price: string | null, said: 'above' | 'below' | null, t: AnswerCopy): AnswerRow {
  const last = watchedPrice(market);
  const far = price === null || last === null ? 0n : parseAmount(price) - parseAmount(last);
  const crosses = said ?? (far > 0n ? 'above' : far < 0n ? 'below' : null);
  const already = said !== null && far !== 0n && (said === 'above') !== far > 0n;
  const from = last === null ? '' : num.price(last);
  return {
    key: `alert:${market.symbol}`,
    label: price === null ? t('Alert open', { coin: market.coinName }) : t('Alert at', { coin: market.coinName, price: num.price(price) }),
    hint:
      price === null
        ? t('Alert form')
        : last === null
          ? t('No price')
          : already
            ? t(said === 'above' ? 'Alert already above' : 'Alert already below', { price: from })
            : crosses
              ? t(crosses === 'above' ? 'Alert rises' : 'Alert falls', { price: from })
              : '',
    tag: t('Alert'),
    icon: 'bell',
    act: {
      do: 'desk',
      desk: market.desk,
      ask: { kind: 'alert', symbol: market.symbol, ...(price === null ? {} : { price }), ...(crosses ? { crosses } : {}) },
    },
  };
}

function alerts(ask: Extract<SearchAsk, { verb: 'alert' }> & { coin: string }, coinName: string, { markets, t }: AnswerWorld): Answer {
  const mine = markets.filter((m) => m.coin === ask.coin);
  const market = mine.find((m) => m.perp) ?? mine[0];
  return market ? answer([alertRow(market, ask.price, ask.crosses, t)]) : answer([], t('Not traded', { coin: coinName }));
}
