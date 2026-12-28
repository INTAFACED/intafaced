/**
 * Questions answered from the person's own account: each figure comes from the field that answers it on every other screen. What
 * couldn't be read isn't told as "none": then nothing of theirs answers, and the general answer stands.
 */
import { carried } from '../../base/carried';
import { coverOf, openPart } from '../../base/cover';
import { stillGoes } from '../../base/fired';
import { madeBy, madeSince, missedIn, missedWords, sinceWords } from '../../base/made';
import { noStopStatus, stopNoun } from '../../base/stop-words';
import { placeOf } from '../../base/total';
import { compare, dec, ratio, roundScaled, SCALE, str, sub, sumOf, times, toFixedString, ZERO } from '../../../data/decimal';
import { nearestStep } from '../../../features/trade/screen/futures/ticket-size';
import { chartValue } from '../../../shared/chart-value';
import { dayDate, weekdayShort } from '../../../shared/time';
import type {
  Change,
  Account,
  Dec,
  Draft,
  Event,
  Known,
  Live,
  Market,
  MarketId,
  Order,
  Past,
  Plug,
  Position,
  Quote,
  Time,
  Trade,
  Who,
} from '../../plug';
import type { Move, Place } from '../../plug/money';
import type { Paid, Told, Topic } from '../../plug/rest';
import { cents, coinOf, shown } from '../orders/words';
import type { Untold } from '../trades-of';
import { inCents } from './fees';
import { find } from './help';
import { spanOf, type Span } from './when';

export interface ToldReads {
  who: Live<Who>;
  account: Live<Account>;
  /** What the last 24 hours brought in the trading account, as every room counts it. */
  day: Live<Change>;
  positions: Live<readonly Position[]>;
  orders: Live<readonly Order[]>;
  past: Live<readonly Past[]>;
  trades: Live<readonly Trade[]>;
  /** Those that ended in the same time and aren't in `trades`, because they began before it. */
  untold: Live<readonly Untold[]>;
  /** Every fee, whatever it was paid for. */
  paid: Live<readonly Paid[]>;
  events: Live<readonly Event[]>;
  /** As the money rooms tell them: open ones first, then the newest. */
  moves: Live<readonly Move[]>;
  places: Live<readonly Place[]>;
  mayLeave: Live<Dec>;
  markets: Live<readonly Market[]>;
  quote(market: MarketId): Live<Quote>;
  preview: Plug['preview'];
  /** Trades, fills and events are read back to here. A time before it can't be answered. */
  reach: Time;
  now(): Time;
}

type Line = Told['lines'][number];
const HOUR = 3_600_000;
const WEEK_DAYS = 6;
const EXAMPLE = 'BTC-PERP';
const NOTHING = { kind: 'something else', id: null } as const;
const DESK = { words: 'Open Desk', to: 'desk' } as const;
const MONEY = { words: 'Open Money', to: 'money' } as const;

/** Null while nobody knows. */
export const valueOf = <T>(one: Pick<Live<T>, 'read'>): T | null => {
  const now: Known<T> = one.read();
  return now.is === 'known' || now.is === 'old' ? now.value : null;
};
const scaled = (amount: Dec | null | undefined) => dec(amount) ?? ZERO;
export const isAbove = (amount: Dec | null | undefined): boolean => scaled(amount) > ZERO;
/** What was paid or made is told to the nearest cent, in a title and in its lines, as every other screen writes the same sum. */
const cent = (amount: Dec): Dec => str(roundScaled(scaled(amount), 2));
const was = (amount: Dec): string => usd(cent(amount));
const usd = (amount: Dec): string => (scaled(amount) < ZERO ? `−$${cents(amount).slice(1)}` : `$${cents(amount)}`);
const total = (amounts: readonly Dec[]): Dec => str(sumOf(amounts.map(scaled)));
const share = (amount: Dec): string => `${toFixedString(roundScaled(times(scaled(amount), 100n * SCALE), 1), 1)}%`;
const day = (at: Time, long = false): string => (long ? `${weekdayShort(at)} ${dayDate(at)}` : dayDate(at));

type Kind = 'blocked' | 'moves' | 'leave' | 'refused' | 'liquidation' | 'stop' | 'funding' | 'fees' | 'did';
/** The first that fits is meant. */
const HEAR: readonly (readonly [Kind, RegExp])[] = [
  ['blocked', /\b(blocked|locked|frozen|restricted|suspend|can.?t trade|cannot trade|not allowed)/i],
  [
    'moves',
    /\b(deposit|arriv|missing|late\b|pending|stuck|on its way|where(.s| is| are) my (money|usdc|funds|coins?|transfer|withdrawal)|transfer)/i,
  ],
  ['leave', /\b(withdraw|take .*out|cash ?out|pay ?out|held|locked in)/i],
  ['refused', /\b(refus|reject|declin|fail|not filled|(didn.t|not) (fill|go)|cancel|expired)/i],
  ['liquidation', /\b(liquidat|liq\b|margin call|wiped)/i],
  ['stop', /\b(stops?\b|stopped|protect|sl\b|auto[- ]?(?:sell|close))/i],
  ['funding', /\bfunding/i],
  ['fees', /\b(fee|cost|charge|commission|expensive|pay\b|paid)/i],
  [
    'did',
    /\b(los[est]\w*|losing|worse|worst|went wrong|in the red|how (am|are|did|have) (i|we)|making money|profits?|pnl|p&l|winning|best)\b/i,
  ],
];

/** Where each amount lies between the lowest and the highest point, one after the other. For drawing. */
function laid(lines: readonly Line[]): readonly Line[] {
  let at = 0;
  const from = lines.map(({ amount }) => {
    if (amount === undefined) return null;
    const start = at;
    at += chartValue(amount);
    return [start, at] as const;
  });
  const all = from.flatMap((one) => one ?? []);
  const [low, high] = [Math.min(0, ...all), Math.max(0, ...all)];
  if (high <= low) return lines;
  const on = (x: number) => (x - low) / (high - low);
  return lines.map((line, i) => {
    const one = from[i];
    return one ? { ...line, part: [on(one[0]), on(one[1])] as const } : line;
  });
}

function leave(reads: ToldReads, topic: Topic | null): Told | null {
  const [places, all] = [valueOf(reads.places), valueOf(reads.mayLeave)];
  const about = { kind: 'move', id: null } as const;
  if (places && all !== null) {
    // first what makes up the sum, then what stays and why. A place nothing can leave is only in the second part: "Spending $0.00" would read as empty.
    const counted = places.filter((place) => !place.aside);
    const lines: Line[] = [
      ...counted.filter((place) => isAbove(place.mayLeave)).map((place) => ({ words: place.name, amount: place.mayLeave })),
      ...counted.flatMap((place) => place.stuck.map((one) => ({ words: one.words, amount: one.amount, bad: true }))),
    ];
    return { title: `${usd(all)} can leave now`, lines: laid(lines), go: MONEY, topic, about };
  }
  const now = valueOf(reads.account);
  if (!now || now.equity === null || now.unread?.includes('withdrawable')) return null;
  const held = str(sub(scaled(now.equity), scaled(now.withdrawable)));
  const lines: Line[] = [
    { words: 'In your trading account', amount: now.equity },
    ...(isAbove(held) ? [{ words: 'Behind positions and orders', amount: held, bad: true }] : []),
    { words: 'Can leave now', amount: now.withdrawable },
  ];
  return { title: `${usd(now.withdrawable)} can leave your trading account`, lines, go: MONEY, topic, about };
}

function refused(reads: ToldReads, topic: Topic | null, asked: string): Told | null {
  const named = (one: Order) => `${one.side === 'buy' ? 'Buy' : 'Sell'} ${shown(one.size)} ${coinOf(one.market)}`;
  const priced = (one: Order) => one.price ?? one.trigger;
  if (/\b(pending|stuck|waiting|late|(not|didn.t) (fill|go))/i.test(asked)) {
    const open = valueOf(reads.orders);
    const first = open?.[0];
    if (open && first) {
      const lines = open.slice(0, 5).map((one) => ({ words: named(one), text: priced(one) ? `at $${shown(priced(one) ?? '')}` : 'open' }));
      const title = open.length === 1 ? 'One order is still open' : `${open.length} orders are still open`;
      return { title, lines, go: DESK, topic, about: { kind: 'order', id: first.id } };
    }
  }
  const past = valueOf(reads.past);
  if (!past) return null;
  const one = past.find((x) => x.ended === 'refused' || x.ended === 'failed') ?? past.find((x) => x.ended !== 'filled');
  if (!one) return { title: 'No declined orders found', lines: [], go: null, topic, about: { kind: 'order', id: null } };
  const price = priced(one.order);
  const lines: Line[] = [
    { words: 'Why', text: one.words, bad: true },
    { words: 'Order', text: named(one.order) },
    ...(price ? [{ words: 'Price', text: `$${shown(price)}` }] : []),
    { words: 'When', text: day(one.at, true) },
  ];
  return {
    title: `Your ${coinOf(one.order.market)} order was ${one.ended}`,
    lines,
    go: DESK,
    topic,
    about: { kind: 'order', id: one.order.id },
  };
}

function liquidation(open: readonly Position[], topic: Topic | null): Told {
  const near = [...open].sort((a, b) => (a.room && b.room ? compare(scaled(a.room), scaled(b.room)) : a.room ? -1 : 1));
  const line = (one: Position): Line => {
    const words = `${coinOf(one.market)} ${one.side} ${one.leverage}×`;
    if (one.liquidation && one.room)
      return {
        words: `${words}, at $${shown(one.liquidation)}`,
        text: `${share(one.room)} away`,
        part: [0, Math.min(1, Math.max(0, chartValue(one.room)))],
        bad: compare(scaled(one.room), (15n * SCALE) / 100n) < 0,
      };
    return { words, text: one.noLiquidation ? 'No price takes it' : 'Not known', ...(one.noLiquidation ? {} : { bad: true }) };
  };
  const [first] = near;
  const title = first?.room ? `${coinOf(first.market)} is nearest, ${share(first.room)} away` : 'No liquidation price is known';
  return { title, lines: near.map(line), go: DESK, topic, about: NOTHING };
}

/** It has no stop, and that was read. */
export const isBare = (one: Position): boolean => !one.stop && !one.fired && one.guardsRead !== 'unknown' && one.guardsRead !== 'old';
/** Its stop closes only a part of it, or nothing because the liquidation comes first. */
export const isWeak = (one: Position): boolean => /part|late/.test(coverOf(one).is);

function stops(open: readonly Position[], topic: Topic | null): Told {
  const [bare, weak] = [open.filter(isBare), open.filter(isWeak)];
  const fired = open.filter((one) => !one.stop && one.fired);
  const unsure = open.some((one) => !one.stop && !one.fired && !bare.includes(one));
  const lines = open.map((one): Line => {
    const words = `${coinOf(one.market)} ${one.side}`;
    const guard = stopNoun(one.side);
    if (!one.stop && one.fired)
      return {
        words: `${words}, its ${guard} fired`,
        text: stillGoes({ side: one.side, fired: one.fired }, coinOf(one.market), shown),
        bad: true,
      };
    if (!one.stop) return { words, text: bare.includes(one) ? noStopStatus(one.side) : 'Not known', bad: true };
    const { result, trigger } = one.stop;
    const at = `${words}, ${guard} at $${shown(trigger)}`;
    const cover = coverOf(one);
    if (cover.is === 'part')
      return { words: at, text: `${openPart(cover, one.size, coinOf(one.market), shown)} has no ${guard}`, bad: true };
    if (cover.is === 'late') return { words: at, text: 'Liquidation comes first', bad: true };
    return { words: at, ...(result ? { amount: result } : { text: 'set' }) };
  });
  const names = (of: readonly Position[]) => of.map((one) => coinOf(one.market)).join(', ');
  const groupGuard = (of: readonly Position[]) => (of.some((p) => p.side === 'short') ? 'auto-close' : 'auto-sell');
  const title =
    bare.length > 0
      ? `No ${groupGuard(bare)} on ${names(bare)}`
      : fired.length > 0
        ? `The ${groupGuard(fired)} on ${names(fired)} fired and isn’t done`
        : weak.length > 0
          ? `Not fully protected: ${names(weak)}`
          : unsure
            ? `Not every ${groupGuard(open)} could be read`
            : `Every position has an ${groupGuard(open)}`;
  return { title, lines, go: DESK, topic, about: NOTHING };
}

/** It left and nobody has seen it arrive. */
export const isUnderWay = (one: Move): boolean => one.endedAt === null;

function moves(reads: ToldReads, topic: Topic | null): Told | null {
  const all = valueOf(reads.moves);
  if (!all) return null;
  const coming = all.filter(isUnderWay);
  const [last] = all;
  const lines = (coming.length > 0 ? coming : all).slice(0, 5).flatMap((one): Line[] => {
    const lost = one.state === 'not credited' || one.state === 'came back';
    return [
      { words: `${one.words}, ${day(one.startedAt)}`, text: `${shown(carried(one))} ${one.asset}`, ...(lost ? { bad: true } : {}) },
      ...(isUnderWay(one) || lost ? [{ words: 'Where it is', text: one.problem ?? one.now.words, ...(lost ? { bad: true } : {}) }] : []),
    ];
  });
  const title =
    coming.length === 1
      ? 'One transfer is on its way'
      : coming.length > 1
        ? `${coming.length} transfers are on their way`
        : last?.state === 'not credited'
          ? 'Your last transfer was not credited'
          : last?.state === 'came back'
            ? 'Your last transfer didn’t go through'
            : 'No transfer is on its way';
  return { title, lines, go: MONEY, topic, about: { kind: 'move', id: (coming[0] ?? last)?.id ?? null } };
}

/** The week that ends today: what "how am I doing" means while no other time is named. */
const week = (now: Time): Span => {
  const today = new Date(now);
  const at = (away: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + away).getTime();
  return { words: 'in the last 7 days', from: at(-WEEK_DAYS), to: at(1) };
};

const isIn =
  (span: Span) =>
  (one: { readonly at: Time }): boolean =>
    one.at >= span.from && one.at < span.to;
function costs(reads: ToldReads, topic: Topic | null, kind: 'fees' | 'funding', span: Span): Told | null {
  const [paid, events] = [valueOf(reads.paid), valueOf(reads.events)];
  if (!paid || !events) return null;
  const inside = isIn(span);
  const each = paid.filter(inside);
  // one that has no price in dollars leaves no sum of them
  if (each.some((one) => one.fee === null)) return null;
  const { fees, lines: kinds } = inCents(each);
  const funding = total(events.filter((one) => one.what === 'funding' && inside(one)).map((one) => one.amount ?? '0'));
  const none = kind === 'fees' && !each.length;
  const title = none
    ? `No fees ${span.words}`
    : kind === 'fees'
      ? `${was(fees)} in fees ${span.words}`
      : `${was(funding)} in funding ${span.words}`;
  const lines = [...(kinds.length > 0 ? kinds : [{ words: 'Fees', amount: '0' }]), { words: 'Funding', amount: cent(funding) }];
  return { title, lines, go: DESK, topic, about: NOTHING };
}

/** What their closed trades did in the time they named: each of its days, and the three that say most. */
function closed(reads: ToldReads, span: Span, asked: string): Told | null {
  const [all, untold] = [valueOf(reads.trades), valueOf(reads.untold)];
  if (!all || !untold) return null;
  const inside = (from: Time, to: Time) => all.filter((one) => one.closedAt >= from && one.closedAt < to);
  const older = (from: Time, to: Time) => untold.filter((one) => one.at >= from && one.at < to);
  const mine = inside(span.from, span.to);
  const missing = older(span.from, span.to);
  const notKnown = missing
    .slice(0, 3)
    .map((one): Line => ({ words: `${coinOf(one.market)}, ${day(one.at, true)}, opened over a week ago`, text: 'Not known', bad: true }));
  if (mine.length === 0 && missing.length > 0) {
    const what = missing.length === 1 ? 'An older trade' : `${missing.length} older trades`;
    return { title: `${what} closed ${span.words}, result not known`, lines: notKnown, go: DESK, topic: null, about: NOTHING };
  }
  if (mine.length === 0) {
    const open = (valueOf(reads.positions) ?? []).slice(0, 3);
    const lines = open.map((one) => ({ words: `${coinOf(one.market)} ${one.side}, still open`, amount: cent(one.profit) }));
    return { title: `No trade of yours closed ${span.words}`, lines, go: DESK, topic: null, about: NOTHING };
  }
  const days: { words: string; amount: Dec | null }[] = [];
  for (let from = span.from; from < span.to;) {
    const next = new Date(from);
    next.setDate(next.getDate() + 1);
    const those = inside(from, next.getTime());
    // its noon is that same day in every time zone a person can choose here
    const words = weekdayShort(from + 12 * HOUR);
    const whole = those.length > 0 && older(from, next.getTime()).length === 0;
    days.push({ words, amount: whole ? total(those.map((one) => one.result)) : null });
    from = next.getTime();
  }
  const sum = total(mine.map((one) => one.result));
  const lost = mine.filter((one) => scaled(one.result) < ZERO);
  const best = lost.length === 0 || /\b(best|good|well|won|winning)\b/i.test(asked);
  const says = [...(best ? mine : lost)].sort((a, b) => compare(scaled(a.result), scaled(b.result)) * (best ? -1 : 1)).slice(0, 3);
  const made = scaled(sum) < ZERO ? `lost ${was(sum).slice(1)}` : `made ${was(sum)}`;
  const without = missing.length > 0 ? `, without ${missing.length} older` : '';
  return {
    title: `Your ${mine.length === 1 ? 'trade' : `${mine.length} trades`} ${made} ${span.words}${without}`,
    ...(days.length > 1 ? { days } : {}),
    lines: [
      ...notKnown,
      ...says.map((one) => ({ words: `${coinOf(one.market)} ${one.side}, ${day(one.closedAt, true)}`, amount: cent(one.result) })),
    ],
    go: DESK,
    topic: null,
    about: NOTHING,
  };
}

function today(reads: ToldReads): Told | null {
  const [now, open] = [valueOf(reads.day), valueOf(reads.positions)];
  if (!now || !open) return null;
  const account = valueOf(reads.account);
  // read before a trade ended, say: then it isn't the sum of now
  const sum = madeSince(reads.day.read(), account && placeOf(account));
  const worst = [...open].sort((a, b) => compare(scaled(a.profit), scaled(b.profit))).slice(0, 4);
  const lines = worst.map((one) => ({ words: `${coinOf(one.market)} ${one.side}, open`, amount: cent(one.profit) }));
  const missed = missedIn(now);
  const isUnknown = missed?.from === null;
  const without = missed && (sum || isUnknown) ? [{ words: missedWords(missed) }] : [];
  const title = sum
    ? `${was(madeBy(sum))} ${sinceWords(sum) ?? 'in 24 hours'}`
    : isUnknown
      ? 'What changed in 24 hours isn’t known'
      : 'Checking what changed in 24 hours…';
  return { title, lines: [...laid(lines), ...without], go: DESK, topic: null, about: NOTHING };
}

/** For somebody with nothing open: the same question, asked of a trade of 100 dollars at the price and the fees of now. Nothing is sent. */
function example(reads: ToldReads, kind: 'stop' | 'fees', topic: Topic | null): Told | null {
  const [mark, market] = [valueOf(reads.quote(EXAMPLE))?.mark, valueOf(reads.markets)?.find((one) => one.id === EXAMPLE)];
  if (!mark || !market) return null;
  const at = (hundredths: bigint) => nearestStep(str((scaled(mark) * (100n - hundredths)) / 100n), market.priceStep(mark), 'near');
  const trade = {
    do: 'open',
    market: EXAMPLE,
    side: 'long',
    size: { in: 'quote', amount: '100' },
    stop: 'none',
    target: 'none',
    leverage: '2',
  } as const;
  const ask = (more: { stop?: Dec; price?: Dec }): Draft => ({
    ...trade,
    kind: more.price ? 'limit' : 'market',
    ...more,
    ...(more.price ? { lasts: 'maker only' as const } : {}),
  });
  if (kind === 'stop') {
    const tries = [1n, 2n, 5n, 10n].flatMap((away) => {
      const lost = reads.preview(ask({ stop: at(away) })).ifStop;
      return lost ? [{ away, lost }] : [];
    });
    const most = tries.at(-1)?.lost;
    const part = (lost: Dec) => [0, chartValue(str(ratio(scaled(lost), scaled(most)) ?? ZERO))] as const;
    const lines = tries.map(({ away, lost }) => ({ words: `Auto-sell ${away}% away`, amount: lost, part: part(lost) }));
    return most ? { title: 'Estimated loss on $100 of Bitcoin', lines, go: DESK, topic, about: NOTHING } : null;
  }
  const [taken, waits] = [reads.preview(ask({})), reads.preview(ask({ price: at(1n) }))];
  if (!taken.fee) return null;
  const lines = [
    { words: 'Fee at the market price', amount: taken.fee },
    ...(waits.fee ? [{ words: 'Fee when your order waits', amount: waits.fee }] : []),
    ...(taken.slippage ? [{ words: 'Price gap in the order book', amount: taken.slippage }] : []),
  ];
  return { title: `${usd(taken.fee)} for $100 of Bitcoin`, lines, go: DESK, topic, about: NOTHING };
}

const kindOf = (asked: string): Kind | undefined => HEAR.find(([, words]) => words.test(asked))?.[0];
/** The time that is asked about, if it was read: one we can't place or didn't read is never answered with another one. */
function reached(reads: ToldReads, span: ReturnType<typeof spanOf>): Span | null {
  const time = span ?? week(reads.now());
  return time !== 'unknown' && time.from >= reads.reach ? time : null;
}
/** Why there is no sum of what was paid then, although all of it was read. */
export function uncounted(reads: ToldReads, asked: string): string | null {
  const kind = kindOf(asked);
  const time = kind === 'fees' || kind === 'funding' ? reached(reads, spanOf(asked, reads.now())) : null;
  return (time && valueOf(reads.paid)?.find((one) => one.why !== null && isIn(time)(one))?.why) ?? null;
}

export function told(reads: ToldReads, asked: string): Told | null {
  const span = spanOf(asked, reads.now());
  const kind = kindOf(asked) ?? (span ? 'did' : null);
  if (!kind) return null;
  const topic = find(asked)[0] ?? null;
  const [who, open] = [valueOf(reads.who), valueOf(reads.positions)];
  const visitor = who?.as === 'visitor';
  if (kind === 'stop' && (visitor || open?.length === 0)) return example(reads, kind, topic);
  // What they already paid is never answered with what a trade would cost.
  const past = /\b(did|have|paid|spent)\b/i.test(asked);
  if (kind === 'fees' && !past && (visitor || (open?.length === 0 && valueOf(reads.paid)?.length === 0)))
    return example(reads, kind, topic);
  if (visitor) return null;
  const inReach = reached(reads, span);
  switch (kind) {
    case 'blocked':
      if (!who?.blocked) return null;
      return {
        title: who.blocked,
        lines: [{ words: who.next?.words ?? 'What stops you', text: who.blocked, bad: true }],
        go: null,
        topic,
        about: NOTHING,
      };
    case 'leave':
      return leave(reads, topic);
    case 'moves':
      return /\border/i.test(asked) && !/deposit|withdraw|transfer/i.test(asked) ? refused(reads, topic, asked) : moves(reads, topic);
    case 'refused':
      return refused(reads, topic, asked);
    case 'liquidation':
      return open && open.length > 0 ? liquidation(open, topic) : null;
    case 'stop':
      return open && open.length > 0 ? stops(open, topic) : null;
    case 'fees':
    case 'funding':
      return inReach && costs(reads, topic, kind, inReach);
    case 'did':
      return inReach && (inReach.words === 'today' ? today(reads) : closed(reads, inReach, asked));
  }
}
