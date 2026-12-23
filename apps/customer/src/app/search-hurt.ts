import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { dec, ratio, sub, ZERO, type Scaled } from '../data/decimal';
import { num } from '../data/figures';
import { marketName } from '../data/market-name';
import {
  addingOrders,
  coverOf,
  exitsOf,
  firstOut,
  isLive,
  kindOf,
  liquidationDistance,
  moveBy,
  percentCosts,
  percentMove,
  stopToOffer,
  weekendOf,
  type Cover,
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
  /** Somebody asked for the lines behind "More" too. */
  readonly all: boolean;
  readonly t: HurtCopy;
}
interface World extends RiskWorld {
  readonly own: OwnRisk;
}
type Fix = Pick<AnswerRow, 'tag' | 'act'>;

const HIDDEN = '••••';
const STOPS_SHOWN = 2;
const NAMES_SHOWN = 3;
/** Five seconds of reading. The lines stand worst first, so what waits behind "More" is what costs the least. */
const ROWS_MOST = 8;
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
  const behind = world.all || answer.rows.length <= ROWS_MOST ? 0 : answer.rows.length - ROWS_MOST + 1;
  const more: AnswerRow = {
    key: 'more',
    label: t('More', { count: behind }),
    hint: '',
    icon: 'layers',
    tag: t('Show them'),
    act: { do: 'more' },
  };
  const rows = behind ? [...answer.rows.slice(0, ROWS_MOST - 1), more] : answer.rows;
  return { ...answer, rows, note: sentence(answer.note, own.reading && t('Reading more')), choose: answer.rows.length > 0 };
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
/** What a move would do, with "about" in front: a stop or a liquidation fills where it can, not where it was set. */
const aboutOf = (world: RiskWorld, value: string): NonNullable<AnswerRow['value']> => {
  const { text, trend } = changeOf(world, value);
  return { text: world.window.account.hidden ? text : world.t('About', { money: text }), trend };
};
/** A price as the position's own row on the desk writes it. */
const priceOf = ({ own }: World, symbol: string, value: string) =>
  num.marketPrice({ tickSize: own.account.markets?.find((m) => m.symbol === symbol)?.tickSize ?? null }, value);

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

function stopFix(world: World, position: VenuePosition, price: string | null = stopPrice(world, position)): Fix {
  const { t } = world;
  const market = listed(world, position.symbol);
  if (!market) return { tag: t('Open'), act: openAct(world, position.symbol) };
  const { symbol, side } = position;
  return {
    tag: price === null ? t('Put a stop') : t('Stop at', { price: num.exactPrice(price) }),
    act: { do: 'desk', desk: market.desk, ask: { kind: 'stop', symbol, side, ...(price === null ? {} : { price, beside: true }) } },
  };
}

function smallerFix(world: World, position: VenuePosition): Fix {
  const { t, window } = world;
  const half = closeRow(position, 50, window);
  const act = half?.act ?? closeRow(position, 100, window)?.act;
  return act ? { tag: t(half ? 'Close half' : 'Close all'), act } : { tag: t('Open'), act: openAct(world, position.symbol) };
}

const coverFor = ({ own }: World, position: VenuePosition): Cover => coverOf(position, own.account, own.fills);

/** A stop that counts for the whole position is there, or it didn't load, and then it isn't called missing. */
const isCovered = ({ kind }: Cover) => kind === 'whole' || kind === 'unread';

/** A stop where none counts for the whole of it, and a smaller position where one does. */
const fixOf = (world: World, position: VenuePosition): Fix =>
  isCovered(coverFor(world, position)) || isPast(position) ? smallerFix(world, position) : stopFix(world, position);

const isPast = (position: VenuePosition) =>
  position.liquidationPrice.known && !isBefore(position, dec(position.liquidationPrice.value) ?? ZERO, priceNow(position));

// Which positions have no stop that counts, and why the one they have doesn't.

const WORTH_LABEL = { late: 'Late stop', limit: 'Limit stop', server: 'Server stop', unsure: 'Unsure stop' } as const;
const WORTH_SAYS = { late: 'Late says', limit: 'Limit says', server: 'Server says', unsure: 'Unsure says' } as const;

function coverWords(world: World, position: VenuePosition, cover = coverFor(world, position)): string | null {
  const { t, window } = world;
  if (cover.kind === 'whole' && cover.price !== null) return t('Stop first', { price: priceOf(world, position.symbol, cover.price) });
  const why = cover.not && t(WORTH_SAYS[cover.not.worth], { price: priceOf(world, position.symbol, cover.not.price) });
  if (cover.kind !== 'part') return why;
  return sentence(
    window.account.hidden ? t('Part hidden') : t('Part covers', { covers: num.exact(cover.covers), of: num.exact(position.size) }),
    why,
  );
}

function costsWords(world: World, position: VenuePosition): string {
  const { t } = world;
  const { liquidationPrice: end } = position;
  const ends = end.known && !isPast(position);
  return t(`Costs ${position.side === 'long' ? 'down' : 'up'}${ends ? ' until' : ''}`, {
    money: money(world, percentCosts(position)),
    price: ends ? priceOf(world, position.symbol, end.value) : '',
  });
}

function bareRow(world: World, position: VenuePosition): AnswerRow {
  const { t } = world;
  const cover = coverFor(world, position);
  const label =
    cover.kind === 'part' ? 'Part stop' : cover.not ? WORTH_LABEL[cover.not.worth] : cover.kind === 'lost' ? 'Lost stop' : 'No stop';
  return {
    key: `bare:${position.symbol}:${position.side}`,
    label: t(label, named(world, position)),
    hint: sentence(coverWords(world, position, cover), costsWords(world, position)),
    icon: 'shield',
    ...fixOf(world, position),
  };
}

function withoutStop(world: World): VenuePosition[] {
  const costs = (position: VenuePosition) => dec(percentCosts(position)) ?? ZERO;
  return world.own.account.positions
    .filter((position) => !isCovered(coverFor(world, position)))
    .sort((a, b) => (costs(b) > costs(a) ? 1 : costs(b) < costs(a) ? -1 : 0));
}

const stopsMissing = ({ own }: World) => own.account.orders === null || own.account.protections === null;
const stopsUnread = (world: World) => !world.own.reading && stopsMissing(world);
const stopsNote = (world: World, bare: readonly VenuePosition[]) =>
  stopsUnread(world) ? world.t('Stops unread') : !bare.length && !world.own.reading && world.t('All have stops');
const slipNote = (world: World) =>
  world.own.account.positions.some((position) => coverFor(world, position).price !== null) && world.t('Slip');

function stops(world: World): Answer {
  const bare = withoutStop(world);
  return {
    rows: bare.map((position) => bareRow(world, position)),
    note: sentence(stopsNote(world, bare), slipNote(world)),
    choose: true,
  };
}

/** Orders that wait and would still open or add to a position: what an account can lose grows when they fill. */
function waitingRow(world: World): AnswerRow[] {
  const { t, own, window } = world;
  const { orders, worth } = addingOrders(own.account);
  const [first] = orders;
  if (!first) return [];
  const ids = orders.flatMap((order) => order.venueClientOrderId ?? []);
  const desk = listed(world, first.symbol)?.desk;
  const coins = new Set(orders.map((order) => coinOf(world, order.symbol)));
  const name = coins.size === 1 ? [...coins][0]! : window.t('All orders');
  return [
    {
      key: 'waiting',
      label: t('Orders add', { count: orders.length }),
      hint: sentence(
        worth === null ? t('Orders worth unknown') : t('Orders worth', { money: money(world, worth), names: namesOf([...coins], t) }),
        t('Orders uncovered'),
      ),
      icon: 'clock',
      ...(desk && ids.length === orders.length
        ? { tag: t('Cancel them', { count: ids.length }), act: { do: 'desk', desk, ask: { kind: 'cancel', name, ids } } }
        : { tag: t('Open'), act: openAct(world, first.symbol) }),
    },
  ];
}

// The whole answer: a line for each thing that could cost the most, worst first.

function everything(world: World): Answer {
  const { t, own } = world;
  const bare = withoutStop(world);
  const first = firstRow(world);
  const others = bare.filter((position) => position !== first.position);
  const shown = others.length > STOPS_SHOWN + 1 ? others.slice(0, STOPS_SHOWN) : others;
  const more = others.slice(shown.length);
  const [five, ten] = [crashRow(world, '5'), crashRow(world, '10')];
  return {
    rows: [
      ...first.rows,
      ...shown.map((position) => bareRow(world, position)),
      ...(more.length
        ? [
            {
              key: 'bare:more',
              label: t('More bare', { count: more.length }),
              hint: '',
              icon: 'shield' as const,
              tag: t('See each'),
              act: { do: 'type' as const, text: 'no stop' },
            },
          ]
        : []),
      ...waitingRow(world),
      ten.row,
      ...weekendRow(world),
      offlineRow(world),
      five.row,
    ],
    note: sentence(
      stopsNote(world, bare),
      slipNote(world),
      first.note,
      ten.liquidates && t('All it holds'),
      unknownNote(world, ten.result, '10%'),
      passedNote(world, ten.result),
      hoursNote(world, weekendOf(own.account).unknown),
      t('All source'),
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
  const price = priceOf(world, position.symbol, at);
  const others = (together?.length ?? 1) - 1;
  const cover = coverFor(world, position);
  return {
    position,
    rows: [
      {
        key: 'first',
        label: t('First out', named(world, position)),
        hint: sentence(
          isPast(position) ? t('Past it', { price }) : t('First at', { price, away: num.share(away) }),
          others > 0 && t('Together', { count: others }),
          coverWords(world, position, cover) ?? (!isCovered(cover) && t(cover.kind === 'lost' ? 'It lost it' : 'It has none')),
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

function weekendRow(world: World): AnswerRow[] {
  const { t, own } = world;
  const { positions, orders } = weekendOf(own.account);
  const [next] = [...positions, ...orders].map((one) => one.close).sort((a, b) => Date.parse(a.closesAt) - Date.parse(b.closesAt));
  if (!next) return [];
  const names = [...positions, ...orders].map(({ close }) => coinOf(world, close.symbol));
  return [
    {
      key: 'weekend',
      label: closeWords(world, next),
      hint: sentence(
        t('Weekend goes on', { names: namesOf(names, t) }),
        orders.length > 0 && t('Orders can fill', { count: orders.length }),
      ),
      icon: 'clock',
      tag: t('See each'),
      act: { do: 'type', text: 'weekend' },
    },
  ];
}

/** The markets whose hours nobody can say, named; every one of them when the list of markets didn't load. */
function hoursNote(world: World, unknown: readonly string[]): string | false {
  const { t, own } = world;
  if (own.account.markets === null) return !own.reading && t('Markets unread');
  const names = unknown.map((symbol) => coinOf(world, symbol));
  return names.length > 0 && t('Weekend unknown', { names: namesOf(names, t) });
}

function weekend(world: World): Answer {
  const { t, own, window } = world;
  const { positions, orders, unknown } = weekendOf(own.account);
  const windows = new Set([...positions, ...orders].map(({ close }) => closeWords(world, close)));
  const shared = windows.size === 1 && `${[...windows][0]}.`;
  const from = (close: LongClose) => !shared && `${closeWords(world, close)}.`;
  const held = positions.map(({ position, close, inside }): AnswerRow => {
    const band = `${num.exact(String(close.bandBps / 100))}%`;
    const { price: stop } = coverFor(world, position);
    return {
      key: `weekend:${position.symbol}:${position.side}`,
      label: nameOf(world, position),
      hint: sentence(
        from(close),
        close.bandMoves === 0 ? t('Band fixed', { band }) : t('Band moves', { band, count: close.bandMoves }),
        inside &&
          position.liquidationPrice.known &&
          t('Liquidation near', { price: priceOf(world, position.symbol, position.liquidationPrice.value) }),
        stop !== null && t('Stop can fill', { price: priceOf(world, position.symbol, stop) }),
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
      !own.reading && own.account.orders === null && t('Orders unread'),
      !own.reading && own.account.orders !== null && !positions.length && !orders.length && !unknown.length && t('Weekend none'),
      hoursNote(world, unknown),
    ),
    choose: true,
  };
}

// A move of the price.

const unknownNote = (world: World, { unknown }: MoveResult, percent: string | null = null) =>
  unknown.length > 0 &&
  world.t(percent ? 'May liquidate by' : 'May liquidate', {
    percent: percent ?? '',
    names: namesOf(
      unknown.map((one) => nameOf(world, one)),
      world.t,
    ),
  });

const passedNote = (world: World, { passed }: MoveResult) =>
  passed.length > 0 &&
  world.t('Not counted on', {
    names: namesOf(
      passed.map((one) => nameOf(world, one)),
      world.t,
    ),
  });

function closesWords(world: World, { closes, unknown }: MoveResult): string {
  const { t } = world;
  const by = (what: MoveResult['closes'][number]['by']) =>
    closes.filter((one) => one.by === what).map((one) => nameOf(world, one.position));
  const [out, stopped, reached] = [by('liquidation'), by('stop'), by('target')];
  const said = sentence(
    out.length > 0 && t('Liquidates', { names: namesOf(out, t) }),
    stopped.length > 0 && t('Stops close', { names: namesOf(stopped, t) }),
    reached.length > 0 && t('Targets close', { names: namesOf(reached, t) }),
  );
  const nothing = unknown.length ? t('Closing unknown') : !stopsMissing(world) && t('Closes nothing');
  return sentence(said || nothing, stopsUnread(world) && t('Stops unread short'));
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
      value: aboutOf(world, worst.change),
      tag: t('See each'),
      act: { do: 'type', text: `what if everything ${worst.falls ? 'falls' : 'rises'} ${percent}%` },
    },
  };
}

type MoveAsk = Extract<RiskAsk, { about: 'move' }>;

function moved(ask: MoveAsk, world: World): Answer {
  const { t, own, window } = world;
  const { account } = own;
  const group = ask.group === 'all' ? null : ask.group;
  const moves = (symbol: string): boolean => {
    if (ask.group === 'all') return true;
    return group ? kindOf(account, symbol) === group : listed(world, symbol)?.coin === ask.coin;
  };
  const coin = ask.coin ? (window.markets.find((one) => one.coin === ask.coin)?.coinName ?? ask.coin) : '';
  const held = account.positions.filter((position) => moves(position.symbol));
  const what = ask.coin ? coin : t(group === 'stocks' ? 'stocks' : 'coins');
  const unsorted = group ? account.positions.filter(({ symbol }) => kindOf(account, symbol) === null) : [];
  const kindNote =
    unsorted.length > 0 &&
    !(own.reading && account.markets === null) &&
    t('Kind unknown', {
      what,
      names: namesOf(
        unsorted.map((one) => nameOf(world, one)),
        t,
      ),
    });
  if (!held.length) return say(unsorted.length ? kindNote || '' : t('No position in', { what }));
  const now = dec(held[0]!.markPrice);
  const target = 'price' in ask.by ? dec(ask.by.price) : null;
  const goes = target !== null && now !== null ? ratio(sub(target, now), now) : null;
  if ('price' in ask.by && goes === null) return say(t('No price of', { coin }));
  const by = 'percent' in ask.by ? percentMove(ask.by.percent, ask.falls) : goes!;
  const result = moveBy(account, (symbol) => (moves(symbol) ? by : null));
  const percent = 'percent' in ask.by ? `${ask.by.percent}%` : '';
  const move =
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
      const unsure = result.unknown.includes(position);
      return {
        key: `move:${position.symbol}:${position.side}`,
        label: nameOf(world, position),
        hint: sentence(
          ...closes.map((one) => closingWords(world, one)),
          unsure && moves(position.symbol) ? unsureWords(world, position, by) : unsure && t('Ends unknown'),
          !unsure && !closes.length && hurts && !stopsMissing(world) && t('Stays open'),
        ),
        icon: 'pulse',
        ...(change === null ? {} : { value: aboutOf(world, change) }),
        ...(hurts ? fixOf(world, position) : { tag: t('Open'), act: openAct(world, position.symbol) }),
      };
    });
  return {
    rows,
    note: sentence(
      t('Move total', { what: move, money: aboutOf(world, result.change).text }),
      result.closes.some((one) => one.by === 'liquidation') && t('All it holds'),
      stopsUnread(world) && t('Stops unread'),
      kindNote,
      unknownNote(world, result),
      passedNote(world, result),
      result.reached.length > 0 && t('Orders on the way', { count: result.reached.length }),
      result.closes.some((one) => one.by === 'stop') && t('Slip'),
    ),
    choose: true,
  };
}

/** The exchange's figures don't say whether the account would hold. What is known is still said: this move passes the price it names. */
function unsureWords(world: World, position: VenuePosition, by: Scaled): string {
  const { t } = world;
  const { liquidationPrice: end } = position;
  const away = dec(liquidationDistance(position));
  const against = position.side === 'long' ? -by : by;
  return end.known && away !== null && against >= away
    ? t('Goes past it', { price: priceOf(world, position.symbol, end.value) })
    : t('Ends unknown');
}

function closingWords(world: World, { position, by, at, whole }: MoveResult['closes'][number]): string {
  const { t } = world;
  const price = at === null ? '' : priceOf(world, position.symbol, at);
  if (by === 'liquidation') return at === null ? t('Liquidated together') : t('Liquidated at', { price });
  return by === 'stop'
    ? t(whole ? 'Stop closes' : 'Stop closes part', { price })
    : t(whole ? 'Target closes' : 'Target closes part', { price });
}

// Going offline.

const stopsOf = ({ own }: World, position: VenuePosition) => exitsOf(position, own.account).filter((one) => one.by === 'stop');

function offlineRow(world: World): AnswerRow {
  const { t, own, when } = world;
  const every = own.account.positions.flatMap((position) => stopsOf(world, position));
  const at = (worth: 'counts' | 'server') => every.filter((one) => one.worth === worth).length;
  const bare = own.account.positions.filter(
    (position) =>
      ['none', 'lost'].includes(coverFor(world, position).kind) && !stopsOf(world, position).some((one) => one.worth === 'server'),
  ).length;
  return {
    key: 'offline',
    label: t('Offline'),
    hint: sentence(
      at('counts') > 0 && t('At exchange', { count: at('counts') }),
      at('counts') > 0 && Boolean(own.cancelsAt) && t('Cancel at', { time: when(own.cancelsAt!) }),
      at('counts') > 0 && !own.reading && own.cancelsAt === undefined && t('Cancel unread'),
      at('server') > 0 && t('On server', { count: at('server') }),
      bare > 0 && t('Without stop', { count: bare }),
      stopsUnread(world) && t('Stops unread short'),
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
  const unread = sentence(
    stopsUnread(world) && t('Stops unread'),
    !own.reading && own.cancelsAt === undefined && t('Cancel unread'),
    !own.reading && own.spotOrders === null && t('Spot unread'),
  );
  if (!positions.length && !spot.length && !waits) return say(sentence(t('No positions'), unread));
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
    const own = stopsOf(world, position);
    if (!own.length)
      return isCovered(coverFor(world, position))
        ? []
        : [
            {
              ...bareRow(world, position),
              hint:
                end.known && !isPast(position)
                  ? t('Bare offline', { price: priceOf(world, position.symbol, end.value) })
                  : t('Bare offline open'),
            },
          ];
    return own.map((stop): AnswerRow => {
      const price = priceOf(world, position.symbol, stop.price);
      const { worth } = stop;
      return {
        key: `stop:${position.symbol}:${position.side}:${stop.price}:${worth}`,
        label: t('Stop of', { ...named(world, position), price }),
        hint:
          worth === 'server' ? t('Server follows') : sentence(t('Exchange keeps'), worth !== 'counts' && t(WORTH_SAYS[worth], { price })),
        icon: 'shield',
        ...(worth === 'server'
          ? stopFix(world, position, stop.price)
          : worth === 'counts'
            ? { tag: t('Open'), act: openAct(world, position.symbol) }
            : fixOf(world, position)),
      };
    });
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
    note: unread,
    choose: true,
  };
}
