/**
 * Questions answered from the person's own account: each figure comes from the field that answers it on every other screen. What
 * couldn't be read isn't told as "none": then nothing of theirs answers, and the general answer stands. Only a question needs it, so it comes with
 * `live/say/whole` and never with the first files.
 */
import { byNameIn } from '../../base/by-name';
import { carried } from '../../base/carried';
import { asksNoPast, asksPastWithdrawal } from '../../base/command/question-words';
import { coverOf, isWeak, openPart, unsureSays } from '../../base/cover';
import { stillGoes } from '../../base/fired';
import { madeBy, madeSince, missedIn, missedWords, sinceWords } from '../../base/made';
import { isOld, oldSince, readAt } from '../../base/old';
import { noStopStatus, stopNoun } from '../../base/stop-words';
import { placeOf } from '../../base/total';
import { compare, dec, ratio, roundScaled, SCALE, str, sub, sumOf, times, toFixedString, ZERO } from '../../../data/decimal';
import { nearestStep } from '../../../features/trade/screen/futures/ticket-size';
import { chartValue } from '../../../shared/chart-value';
import { dayDate, weekdayShort } from '../../../shared/time';
import type { Dec, Draft, Live, Order, Position, Time } from '../../plug';
import type { Told, Topic } from '../../plug/rest';
import { cents, coinOf, shown } from '../orders/words';
import { inCents } from './fees';
import { find } from './help';
import { isAbove, isBare, isUnderWay, valueOf, type ToldReads } from './reads';
import { spanOf, type Span } from './when';

type Line = Told['lines'][number];
const HOUR = 3_600_000;
const WEEK_DAYS = 6;
const EXAMPLE = 'BTC-PERP';
const NOTHING = { kind: 'something else', id: null } as const;
const DESK = { words: 'Open Desk', to: 'desk' } as const;
const MONEY = { words: 'Open Money', to: 'money' } as const;

const scaled = (amount: Dec | null | undefined) => dec(amount) ?? ZERO;
/** What was paid or made is told to the nearest cent, in a title and in its lines, as every other screen writes the same sum. */
const cent = (amount: Dec): Dec => str(roundScaled(scaled(amount), 2));
const was = (amount: Dec): string => usd(cent(amount));
const usd = (amount: Dec): string => (scaled(amount) < ZERO ? `−$${cents(amount).slice(1)}` : `$${cents(amount)}`);
const total = (amounts: readonly Dec[]): Dec => str(sumOf(amounts.map(scaled)));
const share = (amount: Dec): string => `${toFixedString(roundScaled(times(scaled(amount), 100n * SCALE), 1), 1)}%`;
const day = (at: Time, long = false): string => (long ? `${weekdayShort(at)} ${dayDate(at)}` : dayDate(at));

/** When the oldest of these was read. Null: all of them are of now. */
const lastRead = (reads: ToldReads, ...of: readonly (Live<unknown> | undefined)[]): string | null => {
  const at = oldSince(...of);
  return at === null ? null : `Your account was last read ${readAt(at, reads.now())}.`;
};
/** An open trade with what it makes. Read before, it may have ended since, and it makes something else now. */
const openLine = (one: Position, isOld: boolean): Line => ({
  words: `${coinOf(one.market)} ${one.side}, ${isOld ? 'open when last read' : 'still open'}`,
  amount: cent(one.profit),
});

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
  // What could leave when it was read is no promise for now. It stays as the reason, with its time, and never as the answer.
  const unsure = (at: Time) => ({
    title: 'What can leave now is being checked',
    before: `As it was ${readAt(at, reads.now())}. It may have changed since.`,
  });
  const could = (at: Time | null) => (at === null ? 'Can leave now' : `Could leave ${readAt(at, reads.now())}`);
  if (places && all !== null) {
    // first what makes up the sum, then what stays and why. A place nothing can leave is only in the second part: "Spending $0.00" would read as empty.
    const counted = places.filter((place) => !place.aside);
    const silent = counted.flatMap((place) => (place.read === 'old' ? [place.at] : []));
    const late = [oldSince(reads.places, reads.mayLeave), ...silent].filter((at) => at !== null);
    const at = late.length > 0 ? Math.min(...late) : null;
    const wallet = counted.find((place) => place.where === 'wallet');
    const byName = wallet && at === null && reads.payable ? byNameIn(wallet, reads.payable.read()) : null;
    // Their limit for a day, or a stop of theirs, holds back what goes to others, and nothing between their own places.
    const pay = at === null && reads.payable ? valueOf(reads.payable) : null;
    const keeps = pay?.keeps && compare(scaled(pay.keeps.left), sumOf([scaled(all), scaled(byName?.amount ?? '0')])) < 0 ? pay.keeps : null;
    const lines: Line[] = [
      ...counted.filter((place) => isAbove(place.mayLeave)).map((place) => ({ words: place.name, amount: place.mayLeave })),
      ...(byName ? [{ words: 'To pay somebody by name', amount: byName.amount }] : []),
      ...counted.flatMap((place) =>
        (byName && place === wallet ? byName.stuck : place.stuck).map((one) => ({ words: one.words, amount: one.amount, bad: true })),
      ),
    ];
    return {
      ...(at !== null
        ? unsure(at)
        : {
            title:
              byName && !isAbove(all)
                ? `${usd(keeps?.left ?? byName.amount)} can be paid by name now`
                : `${usd(all)} can ${keeps ? 'move between your own places' : 'leave now'}`,
          }),
      ...(keeps || byName ? { before: [keeps?.words, byName && `${byName.needs}.`].filter(Boolean).join(' ') } : {}),
      // nothing there and nothing held back is an answer too
      lines: lines.length > 0 ? laid(lines) : [{ words: could(at), amount: all }],
      go: MONEY,
      topic,
      about,
    };
  }
  const now = valueOf(reads.account);
  if (!now || now.equity === null || now.unread?.includes('withdrawable')) return null;
  // what can leave is never said higher than it is, and what is held is the rest of the sum as it is written
  const [worth, may] = [cent(now.equity), str(roundScaled(scaled(now.withdrawable), 2, 'down'))];
  const held = str(sub(scaled(worth), scaled(may)));
  const at = oldSince(reads.account);
  const lines: Line[] = [
    { words: 'In your trading account', amount: worth },
    ...(isAbove(held) ? [{ words: 'Behind positions and orders', amount: held, bad: true }] : []),
    { words: could(at), amount: may },
  ];
  return { ...(at === null ? { title: `${usd(may)} can leave your trading account` } : unsure(at)), lines, go: MONEY, topic, about };
}

function refused(reads: ToldReads, topic: Topic | null, asked: string): Told | null {
  const named = (one: Order) => `${one.side === 'buy' ? 'Buy' : 'Sell'} ${shown(one.size)} ${coinOf(one.market)}`;
  const priced = (one: Order) => one.trigger ?? one.price;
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

/**
 * What they had open when it was read last, and no more: whether a stop still stands and how far a liquidation is may have changed since. The names stay,
 * so that a question about one coin is still answered.
 */
function notNow(open: readonly Position[], when: string, topic: Topic | null): Told {
  const lines = open.map((one): Line => ({ words: `${coinOf(one.market)} ${one.side}`, text: 'Being checked', bad: true }));
  return {
    title: 'Your current risk can’t be confirmed',
    lines: lines.length > 0 ? lines : [{ words: 'Your trades', text: 'Being checked' }],
    before: `${when} We keep checking.`,
    go: DESK,
    topic,
    about: NOTHING,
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

function stops(open: readonly Position[], topic: Topic | null): Told {
  const [bare, weak] = [open.filter(isBare), open.filter(isWeak)];
  const fired = open.filter((one) => coverOf(one).is === 'fired');
  const unsure = open.some((one) => coverOf(one).is === 'unread');
  const lines = open.map((one): Line => {
    const words = `${coinOf(one.market)} ${one.side}`;
    const guard = stopNoun(one.side);
    const cover = coverOf(one);
    if (cover.is === 'fired' && one.fired)
      return {
        words: `${words}, its ${guard} fired`,
        text: stillGoes({ side: one.side, fired: one.fired }, coinOf(one.market), shown),
        bad: true,
      };
    if (!one.stop) return { words, text: bare.includes(one) ? noStopStatus(one.side) : 'Not known', bad: true };
    const { result, trigger } = one.stop;
    const at = `${words}, ${guard} at $${shown(trigger)}`;
    if (cover.is === 'unread') return { words: at, text: 'Not known', bad: true };
    if (cover.is === 'part')
      return { words: at, text: `${openPart(cover, one.size, coinOf(one.market), shown)} has no ${guard}`, bad: true };
    if (cover.is === 'late') return { words: at, text: 'Liquidation comes first', bad: true };
    if (cover.is === 'unsure') return { words: at, text: unsureSays(cover, guard), bad: true };
    return { words: at, ...(result ? { amount: result } : { text: 'set' }) };
  });
  const names = (of: readonly Position[]) => of.map((one) => coinOf(one.market)).join(', ');
  const title =
    bare.length > 0
      ? `No stop loss on ${names(bare)}`
      : fired.length > 0
        ? `The stop loss on ${names(fired)} fired and isn’t done`
        : weak.length > 0
          ? `Not fully protected: ${names(weak)}`
          : unsure
            ? `Not every stop loss could be read`
            : `Every position has a stop loss`;
  return { title, lines, go: DESK, topic, about: NOTHING };
}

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

/** What a sum of closed trades holds and what it leaves out: what was booked in that time is another one (#20078). */
const ENDED = 'This counts trades that ended, each with its own fees and funding. What trades still open have cost is left out.';
/** What their closed trades did in the time they named: each of its days, and the three that say most. */
function closed(reads: ToldReads, span: Span, asked: string): Told | null {
  const [all, untold] = [valueOf(reads.trades), valueOf(reads.untold)];
  if (!all || !untold) return null;
  const endedBy = (...of: readonly Live<unknown>[]) => ({
    when: span.words,
    counts: [ENDED, lastRead(reads, reads.trades, reads.untold, ...of)].filter(Boolean).join(' '),
  });
  const ended = endedBy();
  const inside = (from: Time, to: Time) => all.filter((one) => one.closedAt >= from && one.closedAt < to);
  const older = (from: Time, to: Time) => untold.filter((one) => one.at >= from && one.at < to);
  const mine = inside(span.from, span.to);
  const missing = older(span.from, span.to);
  const notKnown = missing
    .slice(0, 3)
    .map((one): Line => ({ words: `${coinOf(one.market)}, ${day(one.at, true)}, opened over a week ago`, text: 'Not known', bad: true }));
  if (mine.length === 0 && missing.length > 0) {
    const what = missing.length === 1 ? 'An older trade' : `${missing.length} older trades`;
    return {
      title: `${what} closed ${span.words}, result not known`,
      lines: notKnown,
      everyCoin: true,
      ended,
      go: DESK,
      topic: null,
      about: NOTHING,
    };
  }
  if (mine.length === 0) {
    const open = (valueOf(reads.positions) ?? []).slice(0, 3);
    const lines = open.map((one) => openLine(one, isOld(reads.positions)));
    return {
      title: `No trade of yours closed ${span.words}`,
      lines,
      everyCoin: true,
      ended: open.length > 0 ? endedBy(reads.positions) : ended,
      go: DESK,
      topic: null,
      about: NOTHING,
    };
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
    everyCoin: true,
    ended,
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
  const lines = worst.map((one) =>
    isOld(reads.positions) ? openLine(one, true) : { words: `${coinOf(one.market)} ${one.side}, open`, amount: cent(one.profit) },
  );
  const when = lastRead(reads, reads.positions, reads.account);
  const missed = missedIn(now);
  const isUnknown = missed?.from === null;
  const without = missed && (sum || isUnknown) ? [{ words: missedWords(missed) }] : [];
  const title = sum
    ? `${was(madeBy(sum))} ${sinceWords(sum) ?? 'in 24 hours'}`
    : isUnknown
      ? 'What changed in 24 hours isn’t known'
      : 'Checking what changed in 24 hours…';
  return {
    title,
    lines: [...laid(lines), ...without],
    everyCoin: true,
    ...(when ? { before: `${when} We keep checking.` } : {}),
    go: DESK,
    topic: null,
    about: NOTHING,
  };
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
    const lines = tries.map(({ away, lost }) => ({ words: `Stop loss ${away}% away`, amount: lost, part: part(lost) }));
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

/** Words of what was, or of how it stands. A time alone says neither: "Can I trade today?" names one too. */
const TOLD_OF =
  /\b(?:did|was|were|went|been|happened|changed|doing|going|gone|made|make|making|earn\w*|won|win|gain\w*|profitabl[ey]|lost|up|down|green|ahead|results?|returns?|perform\w*|trades|trading|closed|summary|recap|review|overview|how(?:['’]?s| is| are))\b/i;
/** Nothing is said but the time: "my week", "and yesterday?". */
const ONLY_TIME =
  /^(?:(?:and|so|what about|how about|my|the|this|last|past|previous|in|on|for|over|a|ago|days?|week|today|yesterday|tonight|24 ?h(?:ours)?|\d+|two|three|four|five|six|seven|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b[\s?!.,]*)+$/i;
const tellsPast = (asked: string): boolean => ONLY_TIME.test(asked.trim()) || TOLD_OF.test(asked);
const kindOf = (asked: string): Kind | undefined => HEAR.find(([, words]) => words.test(asked))?.[0];
/** The time that is asked about, if it was read: one we can't place or didn't read is never answered with another one. */
function reached(reads: ToldReads, span: ReturnType<typeof spanOf>): Span | null {
  const time = span ?? week(reads.now());
  return time !== 'unknown' && time.from >= reads.reach ? time : null;
}
/** Why there is no sum of what was paid then, although all of it was read. */
export function uncounted(reads: ToldReads, asked: string): string | null {
  const kind = asksNoPast(asked) ? null : kindOf(asked);
  const time = kind === 'fees' || kind === 'funding' ? reached(reads, spanOf(asked, reads.now())) : null;
  return (time && valueOf(reads.paid)?.find((one) => one.why !== null && isIn(time)(one))?.why) ?? null;
}

export function told(reads: ToldReads, asked: string): Told | null {
  const span = spanOf(asked, reads.now());
  const kind = kindOf(asked) ?? (span && tellsPast(asked) ? 'did' : null);
  if (!kind) return null;
  const topic = find(asked)[0] ?? null;
  const [who, open] = [valueOf(reads.who), valueOf(reads.positions)];
  const visitor = who?.as === 'visitor';
  if ((kind === 'liquidation' || kind === 'stop') && !visitor) {
    // Their orders are what protects the trades, so one of before can't say it either.
    const when = lastRead(reads, reads.positions, kind === 'stop' ? reads.orders : undefined);
    if (open && when) return notNow(open, when, topic);
  }
  if (kind === 'stop' && (visitor || open?.length === 0)) return example(reads, kind, topic);
  // What they already paid is never answered with what a trade would cost.
  const past = /\b(did|have|paid|spent)\b/i.test(asked);
  if (kind === 'fees' && !past && (visitor || (open?.length === 0 && valueOf(reads.paid)?.length === 0)))
    return example(reads, kind, topic);
  if (visitor) return null;
  // What is still to come is never answered with what was.
  const inReach = asksNoPast(asked) ? null : reached(reads, span);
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
      if (asksPastWithdrawal(asked))
        return {
          title: 'Past withdrawals',
          lines: [{ words: 'Open Activity', text: 'Choose Money to see each transfer.' }],
          before: 'Check the amount and status of each withdrawal there.',
          go: { words: 'Open Activity', to: 'journal' },
          topic: null,
          about: NOTHING,
        };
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
