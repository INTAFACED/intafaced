import { num } from '../data/figures';
import { marketVenue } from '../data/market-name';
import {
  beyondPrice,
  centsDown,
  centsUp,
  figuresOf,
  isStopOf,
  lateStop,
  liquidatedFirst,
  partOf,
  partTooSmall,
  stopAway,
  stopLeft,
  type TradeFacts,
  type TradeFigures,
  type TradeRefusal,
  type TypedAmount,
  type VenuePosition,
} from '../features/trade/plain';
import type { AskedExit, DeskAsk } from '../shared/desk-ask';
import { formatAmount, parseAmount } from '../shared/money';
import type { AnswerCopy } from './search-answer-copy';
import type { Answer, AnswerMarket, AnswerRow, AnswerWorld } from './search-answers';
import type { PlanAsk, PlannedAsk, TypedStop } from './search-plan';

type Side = 'buy' | 'sell';
type OneOf<V extends PlannedAsk['verb']> = Extract<PlannedAsk, { verb: V }>;
/** One way to take the line. A bare number can make it two. */
interface Reading {
  readonly key: string;
  readonly entry: string | null;
  readonly size: { readonly risk: string } | TypedAmount | null;
  readonly stop: TypedStop | null;
  /** The stop's figure can be its price or its distance, and this is one of the two. */
  readonly unclear?: 'price' | 'distance';
}

/** The same way to take it, with its stop at a price or a percent, as the ticket takes one. */
type Placed = Reading & { readonly stop: AskedExit | null };

const HIDDEN = '••••';
const SMALLEST_DOLLAR_ORDER = parseAmount('1');
const MOST_NAMED = 4;
const says = (rows: AnswerRow[], note: string | null = null, choose = false): Answer => ({ rows, note, choose });
const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');
const held = (p: VenuePosition) => parseAmount(p.size) > 0n;
const sideOf = (side: Side) => (side === 'buy' ? 'long' : 'short');

const stillReads = (t: AnswerCopy, what: 'Positions wait' | 'Plan reads'): Answer => ({ ...says([], t(what)), reads: true });

const tryRow = (text: string, label: string, t: AnswerCopy): AnswerRow => ({
  key: `try:${text}`,
  label,
  hint: '',
  tag: t('Try'),
  icon: 'arrow',
  act: { do: 'type', text },
});

/** The markets a coin's name can mean here. The exchange's own market is the one meant; without it, each of the others. */
export function futuresOf(coin: string, markets: readonly AnswerMarket[]): readonly AnswerMarket[] {
  const every = markets.filter((market) => market.perp && market.coin === coin);
  const main = every.find((market) => marketVenue(market.symbol) === null);
  return main ? [main] : every;
}

/** Close enough to the price to be meant as one. */
const nearlyAt = (figure: string, last: string): boolean => {
  const [typed, now] = [parseAmount(figure), parseAmount(last)];
  return typed * 2n >= now && typed <= now * 2n;
};

function readingsOf(ask: PlanAsk, last: string | null): readonly Reading[] | 'no price' | 'two entries' {
  const { stop } = ask;
  const size = ask.risk !== null ? { risk: ask.risk } : ask.amount;
  if (ask.bare === null) return [{ key: 'one', entry: ask.entry, size, stop }];
  const { amount, behindName } = ask.bare;
  const asEntry: Reading = { key: 'entry', entry: amount, size, stop };
  const asDollars: Reading = { key: 'dollars', entry: ask.entry, size: { in: 'dollars', amount }, stop };
  const asCoins: Reading = { key: 'coins', entry: ask.entry, size: { in: 'coins', amount }, stop };
  if (size !== null) return ask.entry === null ? [asEntry] : 'two entries';
  if (last === null) return 'no price';
  const typed = parseAmount(amount);
  if (ask.entry === null && nearlyAt(amount, last)) return behindName ? [asEntry] : [asEntry, asDollars];
  return typed < SMALLEST_DOLLAR_ORDER ? [asCoins] : [asDollars, asCoins];
}

/**
 * “stop 500” with the price at 45,000. A stop at half the entry or less, or at double and more, comes after the liquidation of every
 * position with a leverage of two, so there the figure can just as well be how far away the stop goes. Nobody guesses which. “Stop 500
 * below” says it is a distance, and only “stop 44,000 below” can be both.
 */
function withStopRead(reading: Reading, side: Side, facts: TradeFacts): readonly Placed[] {
  const { stop, entry, key } = reading;
  if (stop?.unit !== 'price' && stop?.unit !== 'away') return [{ ...reading, stop }];
  const bare = figuresOf({ side, entry, size: null, stop: null, target: null }, facts);
  if (!bare.ok) return [{ ...reading, stop: null }];
  const asPrice = { ...reading, stop: { unit: 'price', text: stop.text } } as const;
  const isPrice = nearlyAt(stop.text, bare.fillsNear);
  if (stop.unit === 'price' && isPrice) return [asPrice];
  const text = stopAway(side, bare.fillsNear, stop.text, facts.market);
  const asDistance = text === null ? [] : [{ ...reading, stop: { unit: 'price', text } } as const];
  if (stop.unit === 'away' && !isPrice) return asDistance;
  return [
    { ...asPrice, key: `${key}:stop-price`, unclear: 'price' },
    ...asDistance.map((one) => ({ ...one, key: `${key}:stop-distance`, unclear: 'distance' }) as const),
  ];
}

const thousandsOf = (dotted: string) => formatAmount(parseAmount(dotted) * 1_000n);

const exitWords = ({ unit, text }: TypedStop) =>
  unit === 'percent' ? `${text}%` : unit === 'r' ? `${text}r` : unit === 'away' ? `$${text} away` : text;

/** The line again, with another stop or what it still lacks. */
function lineOf(ask: PlanAsk, over: Partial<PlanAsk> = {}): string {
  const all = { ...ask, ...over };
  return [
    sideOf(all.side),
    all.coin?.toLowerCase(),
    all.amount && (all.amount.in === 'dollars' ? `$${all.amount.amount}` : all.amount.amount),
    all.entry ? `at ${all.entry}` : all.bare?.behindName ? `at ${all.bare.amount}` : all.bare?.amount,
    all.risk && `risk $${all.risk}`,
    all.stop && `stop ${exitWords(all.stop)}`,
    all.target && `target ${exitWords(all.target)}`,
  ]
    .filter(Boolean)
    .join(' ');
}

const EXAMPLE = (coin: string) => `long ${coin.toLowerCase()} risk $200 stop 2% target 2r`;
export const planExample = (coin: string, t: AnswerCopy): AnswerRow[] => [tryRow(EXAMPLE(coin), EXAMPLE(coin), t)];

export function plans(ask: PlanAsk, coinName: string | null, world: AnswerWorld): Answer {
  const { t, account, markets, typed } = world;
  const goOn = (more: string) => [tryRow(`${typed} ${more}`, `${typed} ${more.trim()}…`, t)];
  if (ask.missing) return says([], t(`Plan needs ${ask.missing}`));
  if (ask.coin === null || coinName === null) return says([], t('Which coin'));
  if (!account.connected) return says([], t('No wallet'));
  if (account.positions === null) return stillReads(t, 'Positions wait');
  const options = futuresOf(ask.coin, markets);
  const [first] = options;
  if (!first) return says([], t('Not on futures', { coin: coinName }));
  if (ask.risk !== null && ask.stop === null) return says(goOn('stop '), t('Plan needs stop'));
  if (ask.target?.unit === 'r' && ask.stop === null) return says(goOn('stop '), t('Plan r needs stop'));
  if (options.length > 1) {
    const [reading] = readingsOf(ask, first.last);
    if (typeof reading !== 'object' || ask.bare) return says([], t('Plan which market bare'));
    const { stop } = ask;
    if (stop?.unit === 'away') return says([], t('Plan stop away market'));
    if (stop?.unit === 'price' && options.some(({ last }) => last !== null && !nearlyAt(stop.text, ask.entry ?? last)))
      return says([], t('Plan stop unclear market', { typed: num.exact(stop.text) }));
    return says(
      options.map((market) => ({ ...planRow(ask, { ...reading, stop }, market, null, t), hint: t('Plan sized in review') })),
      t('Which market'),
      true,
    );
  }

  const dotted = ask.dotted.find((figure) => first.last !== null && nearlyAt(thousandsOf(figure), first.last));
  if (dotted) {
    const thousands = thousandsOf(dotted);
    const line = typed.replace(dotted, thousands);
    return says(line === typed ? [] : [tryRow(line, line, t)], t('Plan dotted', { typed: dotted, meant: thousands }));
  }

  const against = account.positions.find((p) => p.symbol === first.symbol && held(p) && p.side !== sideOf(ask.side));
  if (against) {
    const word = ask.coin.toLowerCase();
    return says(
      [tryRow(`flip ${word}`, `flip ${word}`, t), tryRow(`close ${word}`, `close ${word}`, t)],
      t('Plan against', { coin: coinName, held: t(against.side), side: t(sideOf(ask.side)) }),
    );
  }

  const readings = readingsOf(ask, first.last);
  if (readings === 'no price') return says([], t('Plan no price', { coin: coinName }));
  if (readings === 'two entries') return says([], t('Not read', { words: ask.bare?.amount ?? '' }));
  const facts = world.facts?.(first.symbol) ?? null;
  if (facts === null) return says([], t('Plan no price', { coin: coinName }));
  if (facts === 'reading') return stillReads(t, 'Plan reads');

  const position = account.positions.find((p) => p.symbol === first.symbol && held(p)) ?? null;
  const read = readings.flatMap((reading) => withStopRead(reading, ask.side, facts));
  if (!read.length) return says([], t('Plan too far'));
  const found = read.map((reading) => ({
    reading,
    got: figuresOf({ side: ask.side, entry: reading.entry, size: reading.size, stop: reading.stop, target: ask.target }, facts),
  }));
  const works = found.flatMap(({ reading, got }) => (got.ok ? { reading, got } : []));
  const [only] = works;
  if (!only) {
    const refused = found[0]!.got as TradeRefusal;
    const near = 'nearest' in refused && (refused.reason === 'stop_side' || refused.reason === 'stop_close') ? refused.nearest : null;
    const better = near === null ? null : lineOf(ask, { stop: { unit: 'price', text: near } });
    return says(better === null ? [] : [tryRow(better, better, t)], whyNot(refused, ask, first, facts, t));
  }
  const rows = works.map(({ reading, got }) => planRow(ask, reading, first, got, t));
  if (ask.stop && works.some(({ reading }) => reading.unclear))
    return says(rows, readings.length > 1 ? t('Which order') : t('Plan stop unclear', { typed: num.exact(ask.stop.text) }), true);
  if (works.length > 1)
    return says(rows, t(works.some(({ reading }) => reading.key === 'entry') ? 'Plan entry or amount' : 'Which reading'), true);
  if (only.got.size === null) return says([...rows, ...goOn('risk $')], t('Plan needs size'));
  return says(rows, position && afterwards(position, only.got, ask, first, world));
}

function planRow(ask: PlanAsk, reading: Placed, market: AnswerMarket, got: TradeFigures | null, t: AnswerCopy): AnswerRow {
  const { symbol, coin, desk, name } = market;
  const side = t(ask.side === 'buy' ? 'Go long' : 'Go short');
  const size = got?.size ?? null;
  const order: Extract<DeskAsk, { kind: 'order' }> = {
    kind: 'order',
    symbol,
    side: ask.side,
    ...(reading.size && 'risk' in reading.size ? { risk: reading.size.risk } : {}),
    ...(reading.size && 'in' in reading.size
      ? reading.size.in === 'dollars'
        ? { value: reading.size.amount }
        : { size: reading.size.amount }
      : {}),
    ...(reading.entry ? { price: reading.entry } : {}),
    ...(reading.stop ? { stop: reading.stop } : {}),
    ...(ask.target ? { target: ask.target } : {}),
  };
  const what = size === null ? coin : `${num.exact(size)} ${coin}`;
  return {
    key: `plan:${symbol}:${reading.key}`,
    label: reading.entry
      ? t('Plan at price', { side, what, price: num.price(reading.entry) })
      : got
        ? t('Plan at market', { side, what, price: num.price(got.fillsNear) })
        : t('Plan on', { side, what, market: name }),
    hint: line(
      got?.stop ? stopWords(got, got.stop, t) : null,
      got?.target
        ? got.makes === null
          ? t('Plan target', { price: num.price(got.target) })
          : t('Plan target makes', { price: num.price(got.target), money: num.money(centsDown(got.makes)) })
        : null,
      got && !got.stop ? t('Plan no stop typed') : null,
      reading.unclear && ask.stop
        ? t(reading.unclear === 'price' ? 'Plan stop is price' : 'Plan stop is distance', { typed: num.exact(ask.stop.text) })
        : null,
      got && size === null ? t('Plan size open') : null,
    ),
    tag: t('Futures'),
    icon: 'trade',
    whole: true,
    act: { do: 'desk', desk, ask: order },
  };
}

/** What the stop costs. The most it can be only where the exchange doesn't close the trade before it. */
function stopWords({ leaves, loses }: TradeFigures, stop: string, t: AnswerCopy): string {
  const price = num.price(stop);
  const late = liquidatedFirst(leaves, stop);
  if (late && leaves.liquidationPrice.known) return t('Plan stop late', { price, at: num.price(leaves.liquidationPrice.value) });
  if (loses === null) return t('Plan stop', { price });
  return t(late === null ? 'Plan stop costs' : 'Plan stop loses', { price, money: num.money(centsUp(loses)) });
}

/** What the account holds once this is in, and how much of that its stops cover. */
function afterwards(position: VenuePosition, got: TradeFigures, ask: PlanAsk, market: AnswerMarket, { account, t }: AnswerWorld): string {
  const add = parseAmount(got.size ?? '0');
  const was = parseAmount(position.size);
  const amount = (value: bigint) => (account.hidden ? HIDDEN : `${num.exact(formatAmount(value))} ${market.coin}`);
  const whole = t('Plan whole', { coin: market.coinName, side: t(position.side), whole: amount(was + add) });
  if (ask.stop === null) return `${whole} ${t('Plan whole no stop')}`;
  const mineLate = lateStop(got.leaves, got.stop);
  const mine = t(mineLate ? 'Plan covers late' : 'Plan covers', { part: amount(add) });
  if (account.orders === null) return `${whole} ${mine}`;
  const inTime = account.orders.filter((order) => !(isStopOf(position, order) && lateStop(got.leaves, order.trigger?.price)));
  const someLate = inTime.length < account.orders.length;
  const earlier = stopLeft(position, { openOrders: inTime, leaving: new Set() });
  const rest = earlier.whole
    ? t('Plan rest covered', { rest: amount(was) })
    : earlier.covers === null
      ? t(someLate ? (mineLate ? 'Plan rest late too' : 'Plan rest late') : 'Plan rest bare', { rest: amount(was) })
      : t('Plan rest part', { covers: amount(parseAmount(earlier.covers)), rest: amount(was) });
  const other = someLate && earlier.covers !== null && !earlier.whole ? t('Plan rest part late') : null;
  return [whole, mine, rest, other].filter(Boolean).join(' ');
}

function whyNot(refused: TradeRefusal, ask: PlanAsk, market: AnswerMarket, facts: TradeFacts, t: AnswerCopy): string {
  const long = ask.side === 'buy';
  switch (refused.reason) {
    case 'no_price':
      return t('Plan no price', { coin: market.coinName });
    case 'fees_unread':
      return t('Plan reads');
    case 'fees_unpublished':
      return t('Plan no fees');
    case 'too_far':
      return t('Plan too far');
    case 'stop_side':
    case 'stop_close': {
      if (refused.nearest === null) return t('Plan no stop works');
      const near = num.price(refused.nearest);
      if (refused.reason === 'stop_close') return t('Plan stop close', { near });
      const { book } = facts;
      const now = (long ? book?.ask : book?.bid) ?? market.last;
      return t(long ? 'Plan stop side long' : 'Plan stop side short', { price: now === null ? near : num.price(ask.entry ?? now), near });
    }
    case 'target_side':
      return t(long ? 'Plan target side long' : 'Plan target side short', { price: num.price(refused.from) });
    case 'off_step':
      return t('Plan off step', { step: refused.step, near: num.exact(refused.nearest) });
    case 'too_small':
      return refused.risks === null
        ? t('Plan too small', { least: num.exact(refused.least), symbol: market.coin })
        : t('Plan too small risk', { least: num.exact(refused.least), symbol: market.coin, risks: num.money(centsUp(refused.risks)) });
    default:
      return refused satisfies never;
  }
}

type HeldHere = { readonly position: VenuePosition; readonly market: AnswerMarket };
function heldOf(coin: string | null, coinName: string | null, { t, account, markets }: AnswerWorld): readonly HeldHere[] | Answer {
  if (!account.connected) return says([], t('No wallet'));
  if (account.positions === null) return stillReads(t, 'Positions wait');
  const mine = account.positions.flatMap((position): HeldHere[] => {
    const market = markets.find((one) => one.symbol === position.symbol);
    return held(position) && market && (coin === null || market.coin === coin) ? [{ position, market }] : [];
  });
  return mine.length ? mine : says([], coinName ? t('No position', { coin: coinName }) : t('No positions'));
}

const oneOrAsk = (rows: AnswerRow[], t: AnswerCopy): Answer => (rows.length > 1 ? says(rows, t('Each review'), true) : says(rows));

const partName = (percent: number, t: AnswerCopy) => (percent === 50 ? t('half') : t('percent', { percent: String(percent) }));

/** Why the review of a stop at the entry would refuse this position. Null when it would not, or when only the exchange can tell. */
function notToEntry({ position, market }: HeldHere, closes: number | null, world: AnswerWorld): { why: string; part?: true } | null {
  const { t, account } = world;
  const { side, size, markPrice, entryPrice } = position;
  const long = side === 'long';
  const words = { coin: market.coinName, side: t(side), entry: num.price(entryPrice), price: num.price(markPrice) };
  if (beyondPrice(position, entryPrice) !== false) return { why: t(long ? 'Even under' : 'Even over', words) };
  const read = world.entryStop?.(position) ?? null;
  const facts = read === 'reading' ? null : read;
  if (facts?.even && beyondPrice(position, facts.even) !== false)
    return { why: t(long ? 'Even fees long' : 'Even fees short', { ...words, even: num.price(facts.even) }) };
  if (closes === null) return null;
  const goes = partOf(size, closes, market.lot);
  const small = facts ? partTooSmall(facts.market, position, goes) : parseAmount(goes) <= 0n ? 'no part' : null;
  if (small === null) return null;
  if (small === 'no part' || account.hidden) return { why: t('Too small', words), part: true };
  const part = { ...words, part: partName(closes, t), worth: num.money(small.worth), least: num.money(small.least) };
  return { why: t('Even part small', part), part: true };
}

export function breakevens(ask: OneOf<'breakeven'>, coinName: string | null, world: AnswerWorld): Answer {
  const { t, account } = world;
  const mine = heldOf(ask.coin, coinName, world);
  if ('note' in mine) return mine;
  if (mine.some(({ position }) => world.entryStop?.(position) === 'reading')) return stillReads(t, 'Plan reads');
  const judged = mine.map((one) => ({ one, no: notToEntry(one, ask.closes, world) }));
  const left = judged.flatMap(({ one, no }) => (no ? [{ one, no }] : []));
  const reasons = left.slice(0, MOST_NAMED).map(({ no }) => no.why);
  if (left.length === mine.length) {
    const [only] = left;
    const word = only?.one.market.coin.toLowerCase();
    return says(left.length === 1 && only?.no.part ? [tryRow(`${word} stop to entry`, `${word} stop to entry`, t)] : [], reasons.join(' '));
  }
  const rows = judged.flatMap(({ one: { position, market }, no }): AnswerRow[] => {
    if (no) return [];
    const words = { coin: market.coinName, side: t(position.side) };
    const part = ask.closes === null ? null : partOf(position.size, ask.closes, market.lot);
    const amount = account.hidden ? HIDDEN : num.exact(part ?? position.size);
    return [
      {
        key: `even:${position.symbol}:${ask.closes ?? ''}`,
        label: ask.closes === null ? t('Even', words) : t('Even and close', { ...words, part: partName(ask.closes, t) }),
        hint: line(
          part === null ? null : t(position.side === 'long' ? 'Even sells' : 'Even buys', { amount, symbol: market.coin }),
          t('Even stop', { entry: num.price(position.entryPrice) }),
        ),
        tag: t('Position'),
        icon: 'shield',
        whole: true,
        act: {
          do: 'desk',
          desk: market.desk,
          ask: { kind: 'breakeven', symbol: position.symbol, side: position.side, ...(ask.closes === null ? {} : { closes: ask.closes }) },
        },
      },
    ];
  });
  const asked = oneOrAsk(rows, t);
  if (!left.length) return asked;
  return { ...asked, note: [asked.note, t('Even left out', { count: left.length }), ...reasons].filter(Boolean).join(' ') };
}

export function flips(ask: OneOf<'flip'>, coinName: string | null, world: AnswerWorld): Answer {
  const { t, account } = world;
  const mine = heldOf(ask.coin, coinName, world);
  if ('note' in mine) return mine;
  const other = mine.filter(({ position }) => position.side !== ask.to);
  if (!other.length) return says([], t('Flip already', { coin: coinName ?? '', side: t(ask.to ?? 'long') }));
  return oneOrAsk(
    other.map(({ position, market }) => {
      const to = position.side === 'long' ? 'short' : 'long';
      const words = { coin: market.coinName, side: t(position.side), other: t(to) };
      return {
        key: `flip:${position.symbol}`,
        label: t('Flip', words),
        hint: t('Flip hint', { ...words, amount: account.hidden ? HIDDEN : num.exact(position.size), symbol: market.coin }),
        tag: t('Position'),
        icon: 'swap',
        whole: true,
        act: { do: 'desk', desk: market.desk, ask: { kind: 'flip', symbol: position.symbol, side: position.side } },
      };
    }),
    t,
  );
}

export function closesRest(ask: OneOf<'closeRest'>, world: AnswerWorld): Answer {
  const { t, account } = world;
  const mine = heldOf(null, null, world);
  if ('note' in mine) return mine;
  const nameOf = (coin: string) => world.markets.find((market) => market.coin === coin)?.coinName ?? coin;
  const keeps = ask.except.map(nameOf).join(', ');
  const goes = mine.filter(({ market }) => !ask.except.includes(market.coin));
  if (!goes.length) return says([], t('Rest none', { keeps }));
  const missing = ask.except.filter((coin) => !mine.some(({ market }) => market.coin === coin)).map(nameOf);
  return says(
    [
      closeManyRow(goes, t('Rest', { keeps }), ask.except.join(), t, {
        keeps,
        spares: world.markets.filter((market) => ask.except.includes(market.coin)).map((market) => market.symbol),
      }),
    ],
    [missing.length ? t('Rest not held', { keeps: missing.join(', ') }) : '', unlistedNote(mine, account, t)].filter(Boolean).join(' ') ||
      null,
  );
}

const unlistedNote = (mine: readonly HeldHere[], account: AnswerWorld['account'], t: AnswerCopy): string => {
  const unlisted = (account.positions ?? []).filter((p) => held(p) && !mine.some(({ position }) => position === p));
  return unlisted.length ? t('Rest unlisted', { names: unlisted.map((p) => p.symbol).join(', ') }) : '';
};

function closeManyRow(
  goes: readonly HeldHere[],
  label: string,
  name: string,
  t: AnswerCopy,
  { keeps, spares }: { keeps: string | null; spares: readonly string[] },
): AnswerRow {
  const named = goes.slice(0, MOST_NAMED).map(({ position, market }) => `${market.coin} ${t(position.side)}`);
  return {
    key: `rest:${name}`,
    label,
    hint: t('Rest hint', { count: goes.length, names: `${named.join(', ')}${goes.length > MOST_NAMED ? ', …' : ''}` }),
    tag: t('Position'),
    icon: 'scale',
    whole: true,
    act: {
      do: 'desk',
      desk: goes[0]!.market.desk,
      ask: { kind: 'close-many', legs: goes.map(({ position: { symbol, side } }) => ({ symbol, side })), keeps, spares },
    },
  };
}

/** "close all": one review for every position first, and behind it each position's own. */
export function closesAll(oneByOne: Answer, world: AnswerWorld): Answer {
  const { t, account } = world;
  const mine = heldOf(null, null, world);
  if ('note' in mine) return mine;
  const all = closeManyRow(mine, t('Rest all', { count: mine.length }), 'all', t, { keeps: null, spares: [] });
  return says([all, ...(mine.length > 1 ? oneByOne.rows : [])], unlistedNote(mine, account, t) || null);
}

export function saves(ask: OneOf<'save'>, world: AnswerWorld): Answer {
  const { t, saved } = world;
  if (ask.why === 'line') return says([], ask.unread.length ? t('Not read', { words: ask.unread.join(' ') }) : t('Save which line'));
  if (ask.name === null) return says([tryRow(`save ${ask.line} as `, t('Save as open'), t)], t('Save needs name'));
  if (ask.why === 'name') return says([], t('Save name taken', { name: ask.name }));
  const { name } = ask;
  return says([
    {
      key: `save:${name}`,
      label: t(saved?.has(name) ? 'Save again' : 'Save', { name }),
      hint: ask.line,
      tag: t('Your words'),
      icon: 'star',
      whole: true,
      act: { do: 'save', name, line: ask.line },
    },
  ]);
}

export const forgets = (ask: OneOf<'forget'>, { t, saved }: AnswerWorld): Answer =>
  says([
    {
      key: `forget:${ask.name}`,
      label: t('Forget', { name: ask.name ?? '' }),
      hint: saved?.get(ask.name ?? '') ?? '',
      tag: t('Your words'),
      icon: 'close',
      act: { do: 'forget', name: ask.name ?? '' },
    },
  ]);

export const notAsSaved = (ask: OneOf<'saved'>, { t, saved }: AnswerWorld): Answer =>
  says([], t(ask.why === 'prices' ? 'Saved prices' : 'Saved figure', { name: ask.name, line: saved?.get(ask.name) ?? '' }));

/** Offered under a line that works, so that it can be kept. */
export const saveRow = ({ typed, t }: AnswerWorld): AnswerRow => ({
  ...tryRow(`save ${typed} as `, t('Save this'), t),
  key: 'save:this',
  tag: t('Your words'),
  icon: 'star',
});
