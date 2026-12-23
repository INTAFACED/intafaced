import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { dec, ratio, sub, ZERO, type Scaled } from '../data/decimal';
import { num } from '../data/figures';
import { marketName } from '../data/market-name';
import {
  exitsOf,
  firstOut,
  isLive,
  moveBy,
  percentCosts,
  percentMove,
  stopOf,
  stopToOffer,
  weekendOf,
  type HurtMarket,
  type LongClose,
  type MoveResult,
  type OwnRisk,
  type VenuePosition,
} from '../features/trade';
import { cancelRow, closeRow, type Answer, type AnswerAct, type AnswerMarket, type AnswerRow, type AnswerWorld } from './search-answers';
import type { RiskAsk } from './search-ask';
import type { HurtCopy } from './search-hurt-copy';

export interface RiskWorld {
  /** What the window knows about its markets, for the rows it already has: a close and a cancel. */
  readonly window: AnswerWorld;
  readonly own: OwnRisk | null;
  readonly failed: boolean;
  readonly when: (at: string) => string;
  readonly now: number;
  readonly t: HurtCopy;
}
interface World extends RiskWorld {
  readonly own: OwnRisk;
}
type Fix = Pick<AnswerRow, 'tag' | 'act'>;

const HIDDEN = '••••';
const STOPS_SHOWN = 2;
const NAMES_SHOWN = 4;
const CRASHES = ['5', '10'] as const;
const GROUP_WORDS = { all: 'All', stocks: 'Stocks', crypto: 'Crypto' } as const;

const say = (note: string, rows: AnswerRow[] = []): Answer => ({ rows, note, choose: false });
const sentence = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(' ');

export function answerRisk(ask: RiskAsk, world: RiskWorld): Answer {
  const { t, own, failed, window } = world;
  if (ask.unread.length)
    return say(t('Not read', { words: ask.unread.join(' ') }), [
      tryRow('what can hurt me', t('Ask all'), t),
      tryRow('what if btc falls 5%', t('Ask move'), t),
    ]);
  if (!window.account.connected) return say(t('No wallet'));
  if (!own) return say(t(failed ? 'Failed' : 'Reading'));
  const answer = answerOwn(ask, { ...world, own });
  return { ...answer, note: sentence(answer.note, own.reading && t('Reading more')), choose: answer.rows.length > 0 };
}

function answerOwn(ask: RiskAsk, world: World): Answer {
  const { t, own } = world;
  const none = !own.account.positions.length;
  switch (ask.about) {
    case 'weekend':
      return weekend(world);
    case 'offline':
      return offline(world);
    case 'move':
      return none ? say(t('No positions')) : moved(ask, world);
    case 'stops':
      return none ? say(t('No positions')) : stops(world);
    case 'all':
      return none ? say(t('No positions')) : everything(world);
    default:
      return ask satisfies never;
  }
}

const tryRow = (text: string, label: string, t: HurtCopy): AnswerRow => ({
  key: `try:${text}`,
  label,
  hint: '',
  tag: t('Try'),
  icon: 'arrow',
  act: { do: 'type', text },
});

// What a position is called, and the fix that stands next to it.

const listed = ({ window }: RiskWorld, symbol: string): AnswerMarket | null => window.markets.find((m) => m.symbol === symbol) ?? null;
const coinOf = (world: RiskWorld, symbol: string) => listed(world, symbol)?.coinName ?? marketName(symbol);
const named = (world: RiskWorld, { symbol, side }: VenuePosition) => ({ coin: coinOf(world, symbol), side: world.t(side) });
const nameOf = (world: RiskWorld, position: VenuePosition) => `${coinOf(world, position.symbol)} ${world.t(position.side)}`;
const money = ({ window }: RiskWorld, value: string | null) => (window.account.hidden ? HIDDEN : num.money(value));
const changeOf = ({ window }: RiskWorld, value: string): NonNullable<AnswerRow['value']> =>
  window.account.hidden ? { text: HIDDEN, trend: 'flat' } : { text: num.moneyChange(value), trend: num.trend(value) };

function namesOf(names: readonly string[], t: HurtCopy): string {
  const each = [...new Set(names)];
  const shown = each.slice(0, NAMES_SHOWN).join(', ');
  return each.length > NAMES_SHOWN ? t('And more', { names: shown, count: each.length - NAMES_SHOWN }) : shown;
}

const openAct = (world: RiskWorld, symbol: string): AnswerAct => ({ do: 'open', href: listed(world, symbol)?.desk ?? '/trade/positions' });

const priceNow = ({ markPrice }: VenuePosition) => dec(markPrice) ?? ZERO;
const isBefore = ({ side }: VenuePosition, price: Scaled, other: Scaled) => (side === 'long' ? price < other : price > other);

/** The offered price as the exchange takes it, rounded toward the price now. Null when none fits between the two. */
function stopPrice(world: World, position: VenuePosition): string | null {
  const offered = stopToOffer(position);
  const tick = world.own.account.markets?.find((m) => m.symbol === position.symbol)?.tickSize;
  if (offered === null || !tick) return null;
  const price = onVenuePriceRule(offered, tick, position.side === 'long' ? 'up' : 'down');
  return isBefore(position, dec(price) ?? ZERO, priceNow(position)) ? price : null;
}

function stopFix(world: World, position: VenuePosition, price: string | null = stopPrice(world, position), says?: string): Fix {
  const { t } = world;
  const market = listed(world, position.symbol);
  if (!market) return { tag: t('Open'), act: openAct(world, position.symbol) };
  const { symbol, side } = position;
  return {
    tag: says ?? (price === null ? t('Put a stop') : t('Stop at', { price: num.exactPrice(price) })),
    act: { do: 'desk', desk: market.desk, ask: { kind: 'stop', symbol, side, ...(price === null ? {} : { price }) } },
  };
}

function smallerFix(world: World, position: VenuePosition): Fix {
  const { t, window } = world;
  const half = closeRow(position, 50, window);
  const act = half?.act ?? closeRow(position, 100, window)?.act;
  return act ? { tag: t(half ? 'Close half' : 'Close all'), act } : { tag: t('Open'), act: openAct(world, position.symbol) };
}

const stopState = ({ own }: World, position: VenuePosition) =>
  stopOf(position, { protections: own.account.protections, fills: own.fills, resting: own.account.orders });

const isBare = (world: World, position: VenuePosition) => ['none', 'lost'].includes(stopState(world, position).kind);

/** A stop where there is none, and a smaller position where there is one. */
const fixOf = (world: World, position: VenuePosition): Fix =>
  isBare(world, position) && !isPast(position) ? stopFix(world, position) : smallerFix(world, position);

const isPast = (position: VenuePosition) =>
  position.liquidationPrice.known && !isBefore(position, dec(position.liquidationPrice.value) ?? ZERO, priceNow(position));

// Which positions have no stop.

const costsWords = (world: World, position: VenuePosition) =>
  world.t(position.side === 'long' ? 'Costs down' : 'Costs up', { money: money(world, percentCosts(position)) });

function bareRow(world: World, position: VenuePosition): AnswerRow {
  const { t, window } = world;
  const stop = stopState(world, position);
  const part = stop.kind === 'set' ? stop.part : null;
  const { liquidationPrice: end } = position;
  return {
    key: `bare:${position.symbol}:${position.side}`,
    label: t(part ? 'Part stop' : stop.kind === 'lost' ? 'Lost stop' : 'No stop', named(world, position)),
    hint: sentence(
      part && !window.account.hidden && t('Part covers', { covers: num.exact(part.covers), of: num.exact(part.of) }),
      costsWords(world, position),
      !part && end.known && !isPast(position) && t('Ends at', { price: num.price(end.value) }),
    ),
    icon: 'shield',
    ...(isPast(position) ? smallerFix(world, position) : stopFix(world, position)),
  };
}

function withoutStop(world: World): VenuePosition[] {
  const costs = (position: VenuePosition) => dec(percentCosts(position)) ?? ZERO;
  return world.own.account.positions
    .filter((position) => {
      const stop = stopState(world, position);
      return stop.kind === 'none' || stop.kind === 'lost' || (stop.kind === 'set' && stop.part !== null);
    })
    .sort((a, b) => (costs(b) > costs(a) ? 1 : costs(b) < costs(a) ? -1 : 0));
}

/** Without both reads a stop may be there that nobody here knows of. */
const exitsUnread = ({ own }: World) => own.account.orders === null || own.account.protections === null;

const stopsUnread = (world: World) =>
  !world.own.reading && world.own.account.positions.some((position) => stopState(world, position).kind === 'unread');
const stopsNote = (world: World, bare: readonly VenuePosition[]) =>
  stopsUnread(world) ? world.t('Stops unread') : !bare.length && !world.own.reading && world.t('All have stops');

function stops(world: World): Answer {
  const bare = withoutStop(world);
  return { rows: bare.map((position) => bareRow(world, position)), note: sentence(stopsNote(world, bare)), choose: true };
}

// The whole answer: a line for each thing that could cost the most, worst first.

function everything(world: World): Answer {
  const { t, own } = world;
  const bare = withoutStop(world);
  const first = firstRow(world);
  const others = bare.filter((position) => position !== first.position);
  const shown = others.length > STOPS_SHOWN + 1 ? others.slice(0, STOPS_SHOWN) : others;
  const more = others.slice(shown.length);
  const crashes = CRASHES.map((percent) => crashRow(world, percent));
  return {
    rows: [
      ...first.rows,
      ...shown.map((position) => bareRow(world, position)),
      ...(more.length
        ? [
            {
              key: 'bare:more',
              label: t(more.every((position) => isBare(world, position)) ? 'More without' : 'More partly', { count: more.length }),
              hint: '',
              icon: 'shield' as const,
              tag: t('See each'),
              act: { do: 'type' as const, text: 'no stop' },
            },
          ]
        : []),
      ...weekendRows(world),
      ...crashes.map((one) => one.row),
      offlineRow(world),
    ],
    note: sentence(
      t('All source'),
      stopsNote(world, bare),
      first.note,
      crashes.some((one) => one.liquidates) && t('All it holds'),
      unknownNote(world, crashes.at(-1)!.result),
      weekendUnread(world, weekendOf(own.account).unknown),
    ),
    choose: true,
  };
}

function firstRow(world: World): { position: VenuePosition | null; rows: AnswerRow[]; note: string } {
  const { t, own } = world;
  const { first, unknown } = firstOut(own.account);
  const unread =
    unknown.length > 0 &&
    t('Liquidation unread', {
      names: namesOf(
        unknown.map((one) => nameOf(world, one)),
        t,
      ),
    });
  if (!first) return { position: null, rows: [], note: sentence(unread || t('None liquidated')) };
  const { position, at, away, together } = first;
  const price = num.price(at);
  const end = dec(at) ?? ZERO;
  const stop = stopState(world, position);
  const before = stop.kind === 'set' && stop.part === null && isBefore(position, end, dec(stop.price) ?? end) ? stop.price : null;
  const others = (together?.length ?? 1) - 1;
  return {
    position,
    rows: [
      {
        key: 'first',
        label: t('First out', named(world, position)),
        hint: sentence(
          isPast(position) ? t('Past it', { price }) : t('First at', { price, away: num.share(away) }),
          others > 0 && t('Together', { count: others }),
          before && t('Stop before', { price: num.price(before) }),
          stop.kind === 'set' && stop.part !== null && t('Part stop', named(world, position)) + '.',
          isBare(world, position) && t('It has none'),
          (isBare(world, position) || (stop.kind === 'set' && stop.part !== null)) && costsWords(world, position),
        ),
        icon: 'pulse',
        ...fixOf(world, position),
      },
    ],
    note: sentence(unread),
  };
}

// The time without an outside price.

function closeWords({ t, when, now }: World, { closesAt, reopensAt }: LongClose): string {
  const runs = Date.parse(closesAt) <= now;
  if (!reopensAt) return runs ? t('Weekend now open') : t('Weekend open', { from: when(closesAt) });
  return runs ? t('Weekend now', { until: when(reopensAt) }) : t('Weekend from', { from: when(closesAt), until: when(reopensAt) });
}

const weekendUnread = (world: World, unknown: readonly string[]) =>
  unknown.length > 0 &&
  !(world.own.reading && world.own.account.markets === null) &&
  world.t('Weekend unknown', {
    names: namesOf(
      unknown.map((symbol) => coinOf(world, symbol)),
      world.t,
    ),
  });

/** A line for each stretch: an index and a share don't close at the same minute. */
function weekendRows(world: World): AnswerRow[] {
  const { t, own } = world;
  const { positions, orders } = weekendOf(own.account);
  const closes = [...positions, ...orders].map((one) => one.close).sort((a, b) => Date.parse(a.closesAt) - Date.parse(b.closesAt));
  return [...new Set(closes.map((close) => closeWords(world, close)))].map((label) => {
    const within = ({ close }: { readonly close: LongClose }) => closeWords(world, close) === label;
    const fills = orders.filter(within).length;
    const names = [...positions, ...orders].filter(within).map(({ close }) => coinOf(world, close.symbol));
    return {
      key: `weekend:${label}`,
      label,
      hint: sentence(t('Weekend goes on', { names: namesOf(names, t) }), fills > 0 && t('Orders can fill', { count: fills })),
      icon: 'clock',
      tag: t('See each'),
      act: { do: 'type', text: 'weekend' },
    };
  });
}

function weekend(world: World): Answer {
  const { t, own, window } = world;
  const { positions, orders, unknown } = weekendOf(own.account);
  const windows = new Set([...positions, ...orders].map(({ close }) => closeWords(world, close)));
  const shared = windows.size === 1 && `${[...windows][0]}.`;
  const from = (close: LongClose) => !shared && `${closeWords(world, close)}.`;
  const held = positions.map(({ position, close, inside }): AnswerRow => {
    const band = `${num.exact(String(close.bandBps / 100))}%`;
    const stop = stopState(world, position);
    return {
      key: `weekend:${position.symbol}:${position.side}`,
      label: nameOf(world, position),
      hint: sentence(
        from(close),
        close.bandMoves === 0 ? t('Band fixed', { band }) : t('Band moves', { band, count: close.bandMoves }),
        inside && position.liquidationPrice.known && t('Liquidation near', { price: num.price(position.liquidationPrice.value) }),
        stop.kind === 'set' && t('Stop can fill', { price: num.price(stop.price) }),
      ),
      icon: 'clock',
      ...fixOf(world, position),
    };
  });
  const waiting = orders.flatMap(({ order, close }): AnswerRow[] => {
    const row = order.trigger || order.reduceOnly ? null : cancelRow(order, window);
    const amount = window.account.hidden ? HIDDEN : num.exact(order.remaining);
    const label = t(order.side === 'buy' ? 'Buy waits' : 'Sell waits', {
      amount,
      symbol: coinOf(world, order.symbol),
      price: num.price(order.price),
    });
    return row ? [{ ...row, label, hint: sentence(from(close), t('Order can fill')), tag: t('Cancel it') }] : [];
  });
  return {
    rows: [...held, ...waiting],
    note: sentence(
      shared,
      !positions.length && !orders.length && !unknown.length && !own.reading && own.account.orders !== null && t('Weekend none'),
      !own.reading && own.account.orders === null && t('Orders unread'),
      weekendUnread(world, unknown),
    ),
    choose: true,
  };
}

// A move of the price.

const unknownNote = (world: World, { unknown }: MoveResult) =>
  unknown.length > 0 &&
  world.t('May liquidate', {
    names: namesOf(
      unknown.map((one) => nameOf(world, one)),
      world.t,
    ),
  });

function closesWords(world: World, { closes, unknown }: MoveResult): string {
  const { t } = world;
  const by = (what: MoveResult['closes'][number]['by']) =>
    closes.filter((one) => one.by === what).map((one) => nameOf(world, one.position));
  const [out, stopped, reached] = [by('liquidation'), by('stop'), by('target')];
  return (
    sentence(
      out.length > 0 && t('Liquidates', { names: namesOf(out, t) }),
      stopped.length > 0 && t('Stops close', { names: namesOf(stopped, t) }),
      reached.length > 0 && t('Targets close', { names: namesOf(reached, t) }),
    ) || t(unknown.length ? 'Closing unknown' : exitsUnread(world) ? 'Stopping unknown' : 'Closes nothing')
  );
}

function crashRow(world: World, percent: string): { row: AnswerRow; result: MoveResult; liquidates: boolean } {
  const { t, own } = world;
  const [fall, rise] = [true, false].map((falls) => ({ falls, ...moveBy(own.account, () => percentMove(percent, falls)) }));
  const worst = (dec(rise!.change) ?? ZERO) < (dec(fall!.change) ?? ZERO) ? rise! : fall!;
  return {
    result: worst,
    liquidates: worst.closes.some((one) => one.by === 'liquidation'),
    row: {
      key: `crash:${percent}`,
      label: t(worst.falls ? 'All falls' : 'All rises', { percent: `${percent}%` }),
      hint: closesWords(world, worst),
      icon: 'chart',
      value: changeOf(world, worst.change),
      tag: t('See each'),
      act: { do: 'type', text: `what if everything ${worst.falls ? 'falls' : 'rises'} ${percent}%` },
    },
  };
}

type MoveAsk = Extract<RiskAsk, { about: 'move' }>;

const isStock = (market: HurtMarket | undefined) =>
  market?.session.known === true && ['stocks', 'indices'].includes(market.session.value.schedule?.covers ?? '');
const isCoin = (market: HurtMarket | undefined) =>
  market !== undefined && !(market.listedBy.known && market.listedBy.value.kind === 'hip3');

function moved(ask: MoveAsk, world: World): Answer {
  const { t, own, window } = world;
  const { account } = own;
  const marketOf = (symbol: string) => account.markets?.find((one) => one.symbol === symbol);
  const moves = (symbol: string): boolean => {
    if (ask.group === 'all') return true;
    if (ask.group) return ask.group === 'stocks' ? isStock(marketOf(symbol)) : isCoin(marketOf(symbol));
    return listed(world, symbol)?.coin === ask.coin;
  };
  if ((ask.group === 'stocks' || ask.group === 'crypto') && account.markets === null)
    return say(t(own.reading ? 'Reading' : 'Markets unread'));
  const coin = ask.coin ? (window.markets.find((one) => one.coin === ask.coin)?.coinName ?? ask.coin) : '';
  const held = account.positions.filter((position) => moves(position.symbol));
  if (!held.length) return say(t('No position in', { what: ask.coin ? coin : t(ask.group === 'stocks' ? 'stocks' : 'coins') }));
  const now = dec(held[0]!.markPrice);
  const target = 'price' in ask.by ? dec(ask.by.price) : null;
  const goes = target !== null && now !== null ? ratio(sub(target, now), now) : null;
  if ('price' in ask.by && goes === null) return say(t('No price of', { coin }));
  const by = 'percent' in ask.by ? percentMove(ask.by.percent, ask.falls) : goes!;
  const result = moveBy(account, (symbol) => (moves(symbol) ? by : null));
  const percent = 'percent' in ask.by ? `${ask.by.percent}%` : '';
  const what =
    'price' in ask.by
      ? t('Coin to', { coin, price: num.price(ask.by.price) })
      : t(`${ask.group ? GROUP_WORDS[ask.group] : 'Coin'} ${ask.falls ? 'falls' : 'rises'}`, { coin, percent });
  const worst = (change: string | null) => dec(change) ?? -(1n << 200n);
  const rows = result.each
    .filter(({ position }) => moves(position.symbol) || result.closes.some((one) => one.position === position))
    .sort((a, b) => (worst(a.change) < worst(b.change) ? -1 : 1))
    .map(({ position, change }): AnswerRow => {
      const closes = result.closes.filter((one) => one.position === position);
      const hurts = change === null || (dec(change) ?? ZERO) < ZERO;
      return {
        key: `move:${position.symbol}:${position.side}`,
        label: nameOf(world, position),
        hint: sentence(...closes.map((one) => closingWords(one, t)), !closes.length && hurts && !exitsUnread(world) && t('Stays open')),
        icon: 'pulse',
        ...(change === null ? {} : { value: changeOf(world, change) }),
        ...(hurts ? fixOf(world, position) : { tag: t('Open'), act: openAct(world, position.symbol) }),
      };
    });
  return {
    rows,
    note: sentence(
      t('Move total', { what, money: changeOf(world, result.change).text }),
      result.closes.some((one) => one.by === 'liquidation') && t('All it holds'),
      !own.reading && exitsUnread(world) && t('Stops unread'),
      unknownNote(world, result),
      result.reached.length > 0 && t('Orders on the way', { count: result.reached.length }),
    ),
    choose: true,
  };
}

function closingWords({ by, at, whole }: MoveResult['closes'][number], t: HurtCopy): string {
  if (by === 'liquidation') return at === null ? t('Liquidated together') : t('Liquidated at', { price: num.price(at) });
  const price = num.price(at);
  return by === 'stop'
    ? t(whole ? 'Stop closes' : 'Stop closes part', { price })
    : t(whole ? 'Target closes' : 'Target closes part', { price });
}

// Going offline.

const stopsOf = ({ own }: World, position: VenuePosition) => exitsOf(position, own.account).filter((one) => one.by === 'stop');

function offlineRow(world: World): AnswerRow {
  const { t, own, when } = world;
  const every = own.account.positions.flatMap((position) => stopsOf(world, position));
  const at = (where: 'exchange' | 'server') => every.filter((one) => one.at === where).length;
  const bare = own.account.positions.filter((position) => isBare(world, position)).length;
  return {
    key: 'offline',
    label: t('Offline'),
    hint: sentence(
      at('exchange') > 0 && t('At exchange', { count: at('exchange') }),
      at('exchange') > 0 && Boolean(own.cancelsAt) && t('Cancel at', { time: when(own.cancelsAt!) }),
      at('server') > 0 && t('On server', { count: at('server') }),
      bare > 0 && t('Without stop', { count: bare }),
      stopsUnread(world) && t('Stops unread'),
    ),
    icon: 'layers',
    tag: t('See each'),
    act: { do: 'type', text: 'what if i go offline' },
  };
}

function offline(world: World): Answer {
  const { t, own, when } = world;
  const { positions, orders } = own.account;
  const waits = orders?.some(isLive) ?? false;
  const spot = (own.spotOrders ?? []).filter((one) => one.triggerPrice !== null && (one.status === 'armed' || one.status === 'open'));
  if (!positions.length && !spot.length && !waits) return say(t('No positions'));
  const cancels: AnswerRow[] =
    own.cancelsAt && waits
      ? [
          {
            key: 'cancels',
            label: t('Cancel on'),
            hint: t('Cancel says', { time: when(own.cancelsAt) }),
            icon: 'clock',
            tag: t('Open'),
            act: openAct(world, positions[0]?.symbol ?? orders![0]!.symbol),
          },
        ]
      : [];
  const held = positions.flatMap((position): AnswerRow[] => {
    const { liquidationPrice: end } = position;
    if (isBare(world, position))
      return [
        {
          ...bareRow(world, position),
          hint: end.known && !isPast(position) ? t('Bare offline', { price: num.price(end.value) }) : t('Bare offline open'),
        },
      ];
    return stopsOf(world, position).map((stop): AnswerRow => ({
      key: `stop:${position.symbol}:${position.side}:${stop.price}:${stop.at}`,
      label: t('Stop of', { ...named(world, position), price: num.price(stop.price) }),
      hint: t(stop.at === 'server' ? 'Server follows' : 'Exchange keeps'),
      icon: 'shield',
      ...(stop.at === 'server'
        ? stopFix(world, position, stop.price, t('Put at exchange'))
        : { tag: t('Open'), act: openAct(world, position.symbol) }),
    }));
  });
  const onSpot = spot.map((one): AnswerRow => ({
    key: `spot:${one.id}`,
    label: t('Spot order', { coin: coinOf(world, one.symbol), price: num.price(one.triggerPrice) }),
    hint: t('Server follows'),
    icon: 'shield',
    tag: t('Open'),
    act: openAct(world, one.symbol),
  }));
  return {
    rows: [...cancels, ...held, ...onSpot],
    note: sentence(
      stopsUnread(world) && t('Stops unread'),
      !own.reading && own.cancelsAt === undefined && t('Cancel unread'),
      !own.reading && own.spotOrders === null && t('Spot unread'),
    ),
    choose: true,
  };
}
