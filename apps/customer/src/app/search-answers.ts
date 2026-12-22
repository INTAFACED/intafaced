import type { IconName } from '@intafaced/ui/app';
import { num } from '../data/figures';
import type { MarketNames } from '../data/market-names';
import { partOf, type VenueOrder, type VenuePosition } from '../features/trade/venue-api';
import type { DeskAsk } from '../shared/desk-ask';
import { formatAmount, parseAmount } from '../shared/money';
import type { AnswerCopy } from './search-answer-copy';
import type { AskedAmount, AskedStep, SearchAsk, TradeAsk as AskedTrade } from './search-ask';
import type { OrderWorld, ReadOrder } from '../features/trade/screen/futures/asked-order';
import { readOrder } from '../features/trade/screen/futures/asked-order';
import {
  alone,
  askedOf,
  cardOf,
  isWhole,
  plainDollars,
  question,
  refusal,
  stillTyping,
  wholeTrade,
  type TradeCard,
  type TypedLine,
} from './search-trade';
import { keysNamed, settleMarket } from './which-market';

export interface AnswerMarket {
  symbol: string;
  name: string;
  coin: string;
  coinName: string;
  perp: boolean;
  last: string | null;
  lot: string;
  desk: string;
  about?: { ticker: string; plain: string | null; list: string; quote: string; volume: string | null; leverage: string | null };
}

export interface OwnAccount {
  connected: boolean;
  positions: readonly VenuePosition[] | null;
  orders: readonly VenueOrder[] | null;
  spotFree: ((coin: string) => string | null) | null;
  hidden: boolean;
}

export type SpotDraft = { asset: string; symbol: string; side: 'buy' | 'sell'; amount: string; inCoin: boolean };
export type AnswerAct =
  | { do: 'desk'; ask: DeskAsk; desk: string }
  | { do: 'spot'; draft: SpotDraft }
  | { do: 'type'; text: string }
  | { do: 'open'; href: string };

export interface AnswerRow {
  key: string;
  label: string;
  hint: string;
  tag: string;
  icon: IconName;
  act: AnswerAct;
  value?: { text: string; trend: 'gain' | 'loss' | 'flat' };
  estimate?: string;
  effect?: { text: string; turns: boolean };
  go?: string;
  trade?: TradeCard;
  offered?: { ticker: string; list: string; plain: string | null; price: string; volume: string; leverage: string };
}
export interface Answer {
  rows: AnswerRow[];
  note: string | null;
  about: string | null;
  choose: boolean;
  detail?: string;
  alone?: boolean;
}

export interface AnswerWorld {
  markets: readonly AnswerMarket[];
  named?: MarketNames;
  account: OwnAccount;
  onFutures: boolean;
  spotForm: boolean;
  typed: string;
  line?: TypedLine;
  order?: OrderWorld | null;
  top: readonly string[];
  here: string | null;
  near: (word: string) => string | null;
  t: AnswerCopy;
}

const ONE = 10n ** 18n;
const HIDDEN = '••••';
const SMALLEST_DOLLAR_ORDER = ONE;
const EXAMPLE_DOLLARS = '$50';

const answer = (rows: AnswerRow[], note: string | null = null, choose = false, about: string | null = null): Answer => ({
  rows,
  note,
  about,
  choose,
});
const typedAlone = (ask: SearchAsk) => isWhole(ask) || ask.verb === 'steps' || ask.verb === 'close-all' || ask.verb === 'wait';
const isLive = (o: VenueOrder) => (o.status === 'open' || o.status === 'partially_filled') && o.venueClientOrderId !== null;
const held = (p: VenuePosition) => parseAmount(p.size) > 0n;
const protects = (o: VenueOrder) => o.reduceOnly || Boolean(o.trigger);

const coinOfMarket = (markets: readonly AnswerMarket[], symbol: string) => markets.find((m) => m.symbol === symbol) ?? null;

const onScreen = (ask: SearchAsk, here: string | null): SearchAsk =>
  ask.verb === 'alert' && ask.coin === null && ask.price !== null && !ask.unread.length ? { ...ask, coin: here } : ask;

export function answerAsk(typed: SearchAsk, world: AnswerWorld): Answer {
  const { t } = world;
  const asked = onScreen(typed, world.here);
  const settled = asked.unread.length ? asked : settleMarket(asked, world);
  if ('rows' in settled) return settled;
  const ask = settled;
  const names = ask.unread.filter((word) => !/^[\d.,$%]+$/.test(word));
  const said = (typedAlone(ask) && names.length ? names : ask.unread).join(' ');
  const coinName = ask.coin
    ? (world.markets.find((m) => m.coin === ask.coin)?.coinName ?? world.named?.several.get(ask.coin)?.said ?? ask.coin)
    : null;
  if (said && world.line && stillTyping(world.line)) return alone(null);
  if (said && typedAlone(ask)) return alone(t(ask.verb === 'close-all' ? 'No such coin' : 'Not read', { words: said }), correction(world));
  if (said && ask.coin === null && !(ask.verb === 'cancel' || ask.verb === 'close' || ask.verb === 'stop' ? /\d/.test(said) : false))
    return answer(examples(ask, world), t('No such coin', { words: said }));
  if (said) return answer(examples(ask, world), t(/^[\d.,]*[.,][\d.,]*$/.test(said) ? 'Number not read' : 'Not read', { words: said }));
  switch (ask.verb) {
    case 'buy':
    case 'sell':
    case 'between':
      if (!ask.coin || !coinName)
        return isWhole(ask) ? alone(t('Which coin'), withCoin(world)) : answer(examples(ask, world), t('Which coin'));
      if (ask.awaits && !(ask.awaits === 'stop' && ask.risk)) return question(ask.awaits, t);
      return ask.verb === 'between' || isWhole(ask)
        ? whole({ ...ask, coin: ask.coin }, coinName, world)
        : trades({ ...ask, verb: ask.verb, coin: ask.coin }, coinName, world);
    case 'wait':
      return waits(ask, world);
    case 'steps':
      return steps(ask, coinName, world);
    case 'close-all':
      return closesAll(ask, world);
    case 'close':
      return closes(ask.coin, coinName, ask.percent, world);
    case 'stop':
      return stops(ask.coin, coinName, ask.price, world);
    case 'cancel':
      return cancels(ask.coin, coinName, ask.side, world);
    case 'alert':
      return ask.coin && coinName ? alerts({ ...ask, coin: ask.coin }, coinName, world) : answer(examples(ask, world), t('Which coin'));
    default:
      return ask satisfies never;
  }
}

const typeRow = (text: string, label: string, icon: IconName = 'arrow'): AnswerRow => ({
  key: `try:${text}`,
  label,
  hint: '',
  tag: '',
  icon,
  act: { do: 'type', text },
});

function withCoin({ markets, here, top, typed }: AnswerWorld): AnswerRow[] {
  return [...new Set([...(here ? [here] : []), ...top])].flatMap((coin) => {
    const market = markets.find((one) => one.coin === coin && one.perp);
    return market ? [typeRow(`${typed} ${coin.toLowerCase()}`, market.coinName, 'trade')] : [];
  });
}

const correction = (world: AnswerWorld): AnswerRow[] => {
  const meant = corrected(world);
  return meant ? [typeRow(meant, meant)] : [];
};

function pickCoin(ask: AskedTrade | Extract<SearchAsk, { verb: 'alert' }>, { markets, top, t }: AnswerWorld): AnswerRow[] {
  const sells = ask.verb === 'sell';
  return top.flatMap((coin) => {
    const name = markets.find((m) => m.coin === coin)?.coinName;
    if (!name) return [];
    const word = coin.toLowerCase();
    if (ask.verb === 'alert') return typeRow(`tell me when ${word} hits ${ask.price ?? ''}`, t('Alert open', { coin: name }), 'bell');
    return typeRow(`${sells ? 'sell' : 'buy'} ${word} `, t(sells ? 'Sell open' : 'Buy open', { coin: name }), 'trade');
  });
}

function corrected({ typed, near, named }: AnswerWorld): string | null {
  let changed = false;
  const words = typed.split(/\s+/).map((word) => {
    const said = word.toLowerCase();
    const coin = named?.coins.has(said) ? null : near(word)?.toLowerCase();
    if (!coin || coin === said) return word;
    changed = true;
    return coin;
  });
  return changed ? words.join(' ') : null;
}

function examples(ask: SearchAsk, world: AnswerWorld): AnswerRow[] {
  const { markets, top } = world;
  const meant = corrected(world);
  if (meant) return [typeRow(meant, meant)];
  if (ask.coin === null && !ask.unread.length && (ask.verb === 'buy' || ask.verb === 'sell' || ask.verb === 'alert'))
    return pickCoin(ask, world);
  const coin = (ask.coin ?? top[0] ?? 'BTC').toLowerCase();
  const last = markets.find((m) => m.coin.toLowerCase() === coin)?.last;
  const text = {
    buy: `buy ${coin} ${EXAMPLE_DOLLARS}`,
    sell: `sell half my ${coin}`,
    close: `close ${coin}`,
    cancel: `cancel my ${coin} orders`,
    stop: `put a stop on my ${coin} at `,
    between: `buy ${coin} ${EXAMPLE_DOLLARS}`,
    wait: `tell me when ${coin} hits `,
    steps: `close half my ${coin}`,
    'close-all': 'close everything',
    alert: last ? `tell me when ${coin} hits ${formatAmount(parseAmount(last))}` : `tell me when ${coin} hits `,
  }[ask.verb];
  return [typeRow(text, text)];
}

const partWord = (percent: number, t: AnswerCopy) => (percent === 50 ? t('half') : t('percent', { percent: String(percent) }));
const times = (a: string, b: string) => formatAmount((parseAmount(a) * parseAmount(b)) / ONE);
const coinsFor = (dollars: string, market: AnswerMarket): string | null => {
  if (market.last === null || parseAmount(market.last) <= 0n) return null;
  const raw = (parseAmount(dollars) * ONE) / parseAmount(market.last);
  const lot = parseAmount(market.lot);
  return formatAmount(lot > 0n ? (raw / lot) * lot : raw);
};

type TradeAsk = AskedTrade & { verb: 'buy' | 'sell'; coin: string };
type Reading = { in: 'dollars' | 'coins'; amount: string };

function whole(ask: AskedTrade & { coin: string }, coinName: string, world: AnswerWorld): Answer {
  const { t, markets, account } = world;
  const market = markets.find((one) => one.perp && one.coin === ask.coin);
  if (!market) return alone(t('Not on futures', { coin: coinName }));
  if (ask.amount?.in === 'share') return alone(t('Say how much'));
  const position = account.positions?.find((one) => one.symbol === market.symbol && held(one));
  const changes = ({ side, size }: ReadOrder) =>
    position && size ? effectOf(position, side, { amount: size, exact: ask.amount?.in === 'coins' }, market, t) : undefined;
  return wholeTrade({ ask, market, readings: readingsOf(ask.amount), changes }, world);
}

function waits(ask: Extract<SearchAsk, { verb: 'wait' }>, { markets, t }: AnswerWorld): Answer {
  const mine = markets.filter((one) => one.coin === ask.coin);
  const market = mine.find((one) => one.perp) ?? mine[0];
  return alone(t('Cannot wait'), market && ask.price !== null ? [alertRow(market, ask.price, ask.crosses, t)] : []);
}

function readingsOf(amount: AskedAmount | null): (Reading | null)[] {
  if (amount === null || amount.in === 'share') return [null];
  if (amount.in !== 'either') return [{ in: amount.in, amount: amount.amount }];
  const coins = { in: 'coins' as const, amount: amount.amount };
  return parseAmount(amount.amount) < SMALLEST_DOLLAR_ORDER ? [coins] : [{ in: 'dollars', amount: amount.amount }, coins];
}

function trades(ask: TradeAsk, coinName: string, world: AnswerWorld): Answer {
  const { t, markets, spotForm, onFutures, order } = world;
  const mine = markets.filter((m) => m.coin === ask.coin);
  const perp = ask.venue === 'spot' ? undefined : mine.find((m) => m.perp);
  const spotMarket = ask.venue === 'futures' ? undefined : mine.find((m) => !m.perp);
  if (!perp && !spotMarket)
    return answer(
      [],
      t(ask.venue === 'spot' ? 'Not on spot' : ask.venue === 'futures' ? 'Not on futures' : 'Not traded', { coin: coinName }),
    );
  if (ask.amount?.in === 'share')
    return ask.verb === 'sell' ? sellsPart(ask, ask.amount.percent, coinName, world) : answer(examples(ask, world), t('Say how much'));
  const readings = readingsOf(ask.amount);
  const read =
    perp && order?.market.symbol === perp.symbol ? readings.map((one) => (one ? readOrder(askedOf(ask, one), order) : null)) : [];
  const [first] = read;
  if (first && !first.ok && readings.length === 1 && (first.refused.why === 'smallest' || first.refused.why === 'largest'))
    return refusal(first.refused, ask, world);
  const cards = read.map((one) => (one?.ok && order ? { trade: cardOf(one.order, ask, { ...world, order }) } : {}));
  const futures = perp ? readings.map((reading, i) => ({ ...futuresRow(ask, reading, perp, world), ...cards[i] })) : [];
  if (spotMarket && ask.limit !== null) {
    if (futures.length) return chosenOf(ask, readings, futures, perp, world);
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
  return chosenOf(
    ask,
    readings,
    onFutures || ask.venue === 'futures' ? [...futures, ...spot] : [...spot, ...futures],
    futures.length ? perp : undefined,
    world,
  );
}

function chosenOf(
  ask: TradeAsk,
  [first, second]: readonly (Reading | null)[],
  rows: AnswerRow[],
  perp: AnswerMarket | undefined,
  { t, account }: AnswerWorld,
): Answer {
  if (!first || !second) return answer(rows.map(inItsMarket));
  const place = rows[0]?.hint ?? '';
  const samePlace = rows.every((row) => row.hint === place);
  const position = account.hidden ? undefined : positionIn(perp, account);
  return answer(
    samePlace ? rows.map((row) => ({ ...row, hint: '' })) : rows.map(inItsMarket),
    t(ask.verb === 'buy' ? 'Buy which' : 'Sell which', {
      dollars: plainDollars(first.amount),
      amount: num.exact(second.amount),
      symbol: ask.coin,
    }),
    true,
    line(
      samePlace ? place : null,
      position ? t('You are', { side: t(position.side), amount: num.exact(position.size), symbol: ask.coin }) : null,
    ) || null,
  );
}

const inItsMarket = (row: AnswerRow): AnswerRow => (row.estimate === undefined ? row : { ...row, hint: line(row.tag, row.hint) });

const positionIn = (market: AnswerMarket | undefined, account: OwnAccount) =>
  account.positions?.find((p) => p.symbol === market?.symbol && held(p));

const namesItsList = (coin: string) => coin.includes(':');

function tradeLabel(verb: 'buy' | 'sell', reading: Reading | null, market: AnswerMarket, t: AnswerCopy): string {
  if (reading === null) return t(verb === 'buy' ? 'Buy open' : 'Sell open', { coin: market.coinName });
  const symbol = namesItsList(market.coin) ? market.coinName : market.coin;
  return reading.in === 'dollars'
    ? t(verb === 'buy' ? 'Buy dollars' : 'Sell dollars', { dollars: plainDollars(reading.amount), symbol })
    : t(verb === 'buy' ? 'Buy coins' : 'Sell coins', { amount: num.exact(reading.amount), symbol });
}

function worthOf(reading: Reading, market: AnswerMarket, t: AnswerCopy, at = market.last): string {
  const priced = { ...market, last: at };
  if (reading.in === 'coins') return at === null ? t('No price') : t('About dollars', { dollars: num.money(times(reading.amount, at)) });
  const coins = coinsFor(reading.amount, priced);
  if (coins === null) return t('No price');
  return parseAmount(coins) > 0n ? t('About coins', { amount: num.exact(coins), symbol: market.coin }) : t('Under smallest');
}

const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

function futuresRow(ask: TradeAsk, reading: Reading | null, market: AnswerMarket, { t, account }: AnswerWorld): AnswerRow {
  const at = ask.limit ? t('At limit', { market: market.name, price: num.price(ask.limit) }) : t('At market', { market: market.name });
  const price = ask.limit ?? market.last;
  const size = reading?.in === 'dollars' ? coinsFor(reading.amount, { ...market, last: price }) : (reading?.amount ?? null);
  return {
    key: `futures:${ask.verb}:${reading?.in ?? 'open'}`,
    label: tradeLabel(ask.verb, reading, market, t),
    hint: reading === null ? t('Choose amount', { market: market.name }) : at,
    ...(reading === null ? {} : { estimate: worthOf(reading, market, t, price) }),
    ...(size && parseAmount(size) > 0n && account.positions && !account.hidden
      ? { effect: effectOf(positionIn(market, account), ask.verb, { amount: size, exact: reading?.in === 'coins' }, market, t) }
      : {}),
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

const saidWithAn = (amount: string) => /^(8|1[18](?!\d))/.test(amount);

function effectOf(
  position: VenuePosition | undefined,
  verb: 'buy' | 'sell',
  size: { amount: string; exact: boolean },
  market: AnswerMarket,
  t: AnswerCopy,
): { text: string; turns: boolean } {
  const going = verb === 'buy' ? 'long' : 'short';
  if (!position) return { text: t('Effect opens', { side: t(going) }), turns: false };
  const grows = position.side === going;
  const change = parseAmount(size.amount);
  const left = parseAmount(position.size) + (grows ? change : -change);
  const side = t(position.side);
  if (left === 0n) return { text: t('Effect closes', { side }), turns: false };
  const amount = num.exact(formatAmount(left < 0n ? -left : left));
  const words = { side, amount, symbol: market.coin, other: t(going) };
  if (left < 0n)
    return { text: t(!size.exact ? 'Effect turns about' : saidWithAn(amount) ? 'Effect turns an' : 'Effect turns', words), turns: true };
  if (grows) return { text: t(size.exact ? 'Effect raises' : 'Effect raises about', words), turns: false };
  return { text: t(size.exact ? 'Effect reduces' : 'Effect reduces about', words), turns: false };
}

function spotRow(ask: TradeAsk, reading: Reading | null, market: AnswerMarket, t: AnswerCopy): AnswerRow {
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
    hint: reading === null ? t('Choose amount spot', { market: market.name }) : t('At market', { market: market.name }),
    ...(reading === null ? {} : { estimate: worthOf(reading, market, t) }),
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
  if (buyBack) return answer([buyBack], t('Is short', { coin: coinName }));
  if (long || (free !== null && parseAmount(free) > 0n)) return answer([], t('Too small', { coin: coinName }));
  return answer(
    [],
    account.connected ? t(account.positions === null ? 'Positions wait' : 'Nothing to sell', { coin: coinName }) : t('No wallet'),
  );
}

function closeRow(position: VenuePosition, percent: number, { markets, account, t }: AnswerWorld): AnswerRow | null {
  const market = coinOfMarket(markets, position.symbol);
  if (!market) return null;
  const size = percent === 100 ? position.size : partOf(position.size, percent, market.lot);
  if (parseAmount(size) <= 0n) return null;
  const words = { coin: market.coinName, side: t(position.side) };
  const amount = account.hidden ? HIDDEN : num.exact(size);
  return {
    key: `close:${position.symbol}:${percent}`,
    label: percent === 100 ? t('Close whole', words) : t('Close part', { ...words, part: partWord(percent, t) }),
    hint: line(t(position.side === 'long' ? 'Close hint sell' : 'Close hint buy', { amount, symbol: market.coin })),
    tag: t('Position'),
    icon: 'scale',
    act: { do: 'desk', desk: market.desk, ask: { kind: 'close', symbol: position.symbol, side: position.side, percent } },
  };
}

function stopRow(position: VenuePosition, price: string | null, { markets, account, t }: AnswerWorld): AnswerRow | null {
  const market = coinOfMarket(markets, position.symbol);
  if (!market) return null;
  const long = position.side === 'long';
  const words = { coin: market.coinName, side: t(position.side) };
  const size = { amount: account.hidden ? HIDDEN : num.exact(position.size), symbol: market.coin };
  return {
    key: `stop:${position.symbol}`,
    label: price === null ? t('Stop open', words) : t('Stop at', { ...words, price: num.price(price) }),
    hint: price === null ? t('Stop form') : t(long ? 'Stop sells' : 'Stop buys', size),
    tag: t('Position'),
    icon: 'shield',
    act: {
      do: 'desk',
      desk: market.desk,
      ask: { kind: 'stop', symbol: position.symbol, side: position.side, ...(price === null ? {} : { price }) },
    },
  };
}

function stops(coin: string | null, coinName: string | null, price: string | null, world: AnswerWorld): Answer {
  const { t, here, markets } = world;
  const every = heldIn(coin, coinName, world);
  if ('note' in every) return every;
  const inView = coin === null && price !== null ? every.filter((p) => coinOfMarket(markets, p.symbol)?.coin === here) : [];
  const held = inView.length ? inView : every;
  const crossed = ({ side, markPrice }: VenuePosition) =>
    price !== null && (side === 'long' ? parseAmount(price) >= parseAmount(markPrice) : parseAmount(price) <= parseAmount(markPrice));
  const able = held.filter((p) => !crossed(p));
  const [first] = held;
  if (!able.length && first)
    return answer([], t(first.side === 'long' ? 'Stop above now' : 'Stop below now', { price: num.price(first.markPrice) }));
  const rows = able.flatMap((p) => stopRow(p, price, world) ?? []);
  return rows.length > 1 ? answer(rows, t('Each review'), true) : answer(rows);
}

function heldIn(coin: string | null, coinName: string | null, { t, account, markets }: AnswerWorld): VenuePosition[] | Answer {
  if (!account.connected) return answer([], t('No wallet'));
  if (account.positions === null) return answer([], t('Positions wait'));
  const wanted = account.positions.filter((p) => held(p) && (coin === null || coinOfMarket(markets, p.symbol)?.coin === coin));
  return wanted.length ? wanted : answer([], coinName ? t('No position', { coin: coinName }) : t('No positions'));
}

function closes(coin: string | null, coinName: string | null, percent: number, world: AnswerWorld): Answer {
  const { t } = world;
  const wanted = heldIn(coin, coinName, world);
  if ('note' in wanted) return wanted;
  const rows = wanted.flatMap((p) => closeRow(p, percent, world) ?? []);
  if (!rows.length) return answer([], t('Too small', { coin: coinName ?? '' }));
  return rows.length > 1 ? answer(rows, t('Each review'), true) : answer(rows);
}

const STEP_WORDS = { long: 'short', short: 'long' } as const;

function steps(ask: Extract<SearchAsk, { verb: 'steps' }>, coinName: string | null, world: AnswerWorld): Answer {
  const { t, markets, account } = world;
  const every = heldIn(ask.coin, coinName, world);
  if ('note' in every) return { ...every, alone: true };
  const wanted = every.filter((one) => ask.side === null || one.side === ask.side);
  if (!wanted.length) return alone(t('No such side', { coin: coinName ?? '', side: t(ask.side ?? 'long') }));
  const crossed = (one: VenuePosition) => ask.steps.flatMap((step) => crossedBy(step, one, t))[0];
  const able = wanted.filter((one) => crossed(one) === undefined);
  const [first] = wanted;
  if (!able.length && first) return alone(crossed(first) ?? null);
  const rows = able.flatMap<AnswerRow>((one) => {
    const market = coinOfMarket(markets, one.symbol);
    if (!market) return [];
    return [
      {
        key: `steps:${one.symbol}`,
        label: t('Steps on', {
          coin: market.coinName,
          side: t(one.side),
          steps: ask.steps.map((step) => stepWords(step, one, t)).join(', '),
        }),
        hint: line(`${account.hidden ? HIDDEN : num.exact(one.size)} ${market.coin}`, market.name),
        tag: t('Position'),
        icon: 'scale',
        act: { do: 'desk', desk: market.desk, ask: { kind: 'steps', symbol: one.symbol, side: one.side, steps: ask.steps } },
      },
    ];
  });
  return { ...answer(rows, rows.length > 1 ? t('Each review') : null, rows.length > 1), alone: true };
}

function stepWords(step: AskedStep, { side, entryPrice }: VenuePosition, t: AnswerCopy): string {
  switch (step.do) {
    case 'close':
      return step.percent === 100 ? t('Step close all') : t('Step close', { part: partWord(step.percent, t) });
    case 'stop':
      return step.at === 'entry' ? t('Step stop entry', { price: num.price(entryPrice) }) : t('Step stop', { price: num.price(step.at) });
    case 'target':
      return t('Step target', { price: num.price(step.at) });
    case 'flip':
      return t('Step flip', { side: t(STEP_WORDS[side]) });
    default:
      return step satisfies never;
  }
}

function crossedBy(step: AskedStep, { side, markPrice, entryPrice }: VenuePosition, t: AnswerCopy): string[] {
  if (step.do !== 'stop' && step.do !== 'target') return [];
  const at = parseAmount(step.at === 'entry' ? entryPrice : step.at);
  const long = side === 'long';
  const waitsBelow = (step.do === 'stop') === long;
  if (waitsBelow ? at < parseAmount(markPrice) : at > parseAmount(markPrice)) return [];
  const price = { price: num.price(markPrice) };
  if (step.do === 'stop') return [t(long ? 'Stop above now' : 'Stop below now', price)];
  return [t(long ? 'Target below now' : 'Target above now', price)];
}

function closesAll({ keep, only, awaits }: Extract<SearchAsk, { verb: 'close-all' }>, world: AnswerWorld): Answer {
  const { t, markets, named } = world;
  const nameOf = (coin: string) => markets.find((one) => one.coin === coin)?.coinName ?? named?.several.get(coin)?.said ?? coin;
  if (awaits) return question(awaits, t);
  const every = heldIn(null, null, world);
  if ('note' in every) return { ...every, alone: true };
  const kept = keep.map((coin) => ({
    coin,
    held: every.filter((one) => keysNamed(coin, named).includes(coinOfMarket(markets, one.symbol)?.coin ?? '')),
  }));
  const absent = kept.find((one) => !one.held.length);
  if (absent) return alone(t('Kept not held', { coin: nameOf(absent.coin) }));
  const stays = new Set(kept.flatMap((one) => one.held.map(({ symbol }) => symbol)));
  const shuts = every.filter((one) => !stays.has(one.symbol) && (only === null || isOne(only, one)));
  const count = shuts.length;
  if (!count) return alone(only === null ? t('Nothing else open') : t('None of those', { only: t(only, { count }) }));
  const names = shuts.map((one) => `${coinOfMarket(markets, one.symbol)?.coin ?? one.symbol} ${t(one.side)}`).join(', ');
  return {
    ...answer([
      {
        key: `close-all:${only ?? ''}`,
        label: keep.length
          ? t('Close all but', { coins: keep.map(nameOf).join(', ') })
          : t('Close count', { count, only: t(only ?? 'open positions', { count }) }),
        hint: names,
        tag: t('Position'),
        icon: 'scale',
        act: {
          do: 'desk',
          desk: shuts.flatMap((one) => coinOfMarket(markets, one.symbol)?.desk ?? [])[0] ?? '',
          ask: { kind: 'close-all', keep: [...stays], ...(only ? { only } : {}) },
        },
      },
    ]),
    alone: true,
  };
}

function isOne(only: 'longs' | 'shorts' | 'winners' | 'losers', { side, unrealisedPnl }: VenuePosition): boolean {
  if (only === 'longs' || only === 'shorts') return `${side}s` === only;
  const result = parseAmount(unrealisedPnl);
  return only === 'winners' ? result > 0n : result < 0n;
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
      protects(order) ? t('Protects this') : null,
    ),
    tag: t('Order'),
    icon: 'close',
    act: { do: 'desk', desk: market.desk, ask: { kind: 'cancel', name: market.coin, ids: [order.venueClientOrderId] } },
  };
}

function cancels(coin: string | null, coinName: string | null, side: 'buy' | 'sell' | null, world: AnswerWorld): Answer {
  const { t, account, markets } = world;
  if (!account.connected) return answer([], t('No wallet'));
  if (account.orders === null) return answer([], t('Orders wait'));
  const wanted = account.orders.filter(
    (o) => isLive(o) && (coin === null || coinOfMarket(markets, o.symbol)?.coin === coin) && (side === null || o.side === side),
  );
  const single = wanted.flatMap((o) => cancelRow(o, world) ?? []);
  if (!single.length) return answer([], coinName ? t('No coin orders', { coin: coinName }) : t('No orders'));
  if (single.length === 1) return answer(single);
  const guards = wanted.filter(protects).length;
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
  return answer([every, ...single]);
}

function alertRow(market: AnswerMarket, price: string | null, said: 'above' | 'below' | null, t: AnswerCopy): AnswerRow {
  const last = market.last;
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
