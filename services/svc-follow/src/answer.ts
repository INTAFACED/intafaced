import type { FollowAnswer, SoFar, Terms } from '@intafaced/follow-contract';
import {
  countedFrom,
  DAY_MS,
  FEW_CLOSED,
  HOUR_MS,
  madeOf,
  settledBy,
  type Answer,
  type Step,
  type Tape,
  type Terms as SumTerms,
} from '@intafaced/follow-sum';
import type { AccountReading, BarReading } from './source.js';
import { MARKETS_MOST, tapeOf } from './tape.js';
import { abs, formatAmount, mul, parseAmount, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';

/** Hyperliquid takes no order below this, unless it closes a whole position (`MIN_ORDER_NOTIONAL` in packages/venue-practice). */
const SMALLEST_ORDER = '10';

export const sumTerms = (terms: Terms, { untilMs, appFeeBps }: { readonly untilMs: number; readonly appFeeBps: Amount }): SumTerms => ({
  money: parseAmount(terms.money),
  fromMs: untilMs - terms.days * DAY_MS,
  untilMs,
  delayMs: terms.delaySeconds * 1_000,
  share: parseAmount(terms.share),
  smallestOrder: parseAmount(SMALLEST_ORDER),
  mostLeverage: parseAmount(terms.mostLeverage),
  mostPerMarket: parseAmount(terms.mostPerMarket),
  mostLoss: parseAmount(terms.mostLoss),
  atStart: terms.atStart,
  appFeeBps,
});

/** Whole cents, always cut toward less for the follower: a gain is never shown larger than it was. */
export function dollars(value: Amount): string {
  const cent = SCALE / 100n;
  const cents = value < ZERO && value % cent !== ZERO ? value / cent - 1n : value / cent;
  const size = cents < 0n ? -cents : cents;
  const whole = (size / 100n).toString().replace(/\B(?=(\d{3})+$)/g, ',');
  const rest = size % 100n;
  return `${cents < 0n ? '−' : ''}$${whole}${rest === 0n ? '' : `.${rest.toString().padStart(2, '0')}`}`;
}
/** A part as percent with one decimal, cut toward zero. */
export function percent(part: Amount): string {
  const tenths = (part * 1_000n) / SCALE;
  const size = tenths < 0n ? -tenths : tenths;
  return `${tenths < 0n ? '−' : ''}${size / 10n}${size % 10n === 0n ? '' : `.${size % 10n}`}%`;
}
/** The same for a loss: never shown smaller than it was. */
export const percentLost = (part: Amount): string => percent(part + ((SCALE / 1_000n - (part % (SCALE / 1_000n))) % (SCALE / 1_000n)));
const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "25 Dec 2026": days count as they are in UTC. */
const day = (atMs: number): string => {
  const at = new Date(atMs);
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
};
const seconds = (n: number): string => (n >= 60 && n % 60 === 0 ? many(n / 60, 'minute') : many(n, 'second'));

const CANNOT: Readonly<Record<NonNullable<FollowAnswer['cannot']>, string>> = {
  never_used: 'Nobody has ever traded with this address there.',
  trading_key: 'This address is a key that trades for another account. Paste the address of that account.',
  no_trades: 'They made no trade in this time.',
  no_worth: 'The exchange doesn’t say how much money they had, so nobody can say how large your trades would have been.',
  too_little_known:
    'They trade so often that the exchange no longer tells of enough of it. Less than two weeks is left, and that says nothing.',
  missing_trades: 'Too many of their trades are missing from what the exchange still tells.',
  no_prices: 'For too many of their trades the prices of that moment are gone.',
  too_few_followed: 'None of their trades could have been copied with this much money and these limits.',
  too_many_markets: `They trade on more than ${MARKETS_MOST} markets. Without all of them the answer would be wrong, and reading them takes too long.`,
  source_wrong: 'What the exchange told of them doesn’t fit together.',
};
const TAKES: Readonly<Record<FollowAnswer['steps'][number]['step'], string>> = {
  not_followed: 'what they made with money and markets you can’t follow',
  start: 'positions they had before you came',
  small: 'trades that are too small for your money',
  limits: 'your own limits',
  later: 'the price moving before your order',
  gap: 'the gap between buyers and sellers',
  exchange_fee: 'the exchange’s fee',
  app_fee: 'our fee',
};
/** The same where it was a loss of the trader's that the follower didn't share. */
const SPARES: Readonly<Partial<typeof TAKES>> = {
  not_followed: 'what they lost with money and markets you can’t follow',
  start: 'what they lost on positions they had before you came',
  small: 'losses on trades that were too small for your money',
  limits: TAKES.limits,
};
const NAMES = {
  start: 'start',
  small: 'small',
  limits: 'limits',
  later: 'later',
  gap: 'gap',
  exchangeFee: 'exchange_fee',
  appFee: 'app_fee',
} as const satisfies Record<Step, FollowAnswer['steps'][number]['step']>;

export function cannotAnswer(
  cannot: NonNullable<FollowAnswer['cannot']>,
  terms: Terms,
  { fromMs, untilMs }: { fromMs: number; untilMs: number },
): FollowAnswer {
  return {
    from: new Date(fromMs).toISOString(),
    until: new Date(untilMs).toISOString(),
    verdict: 'cannot',
    cannot,
    says: ['Nobody can say what following them would have left you.', CANNOT[cannot]],
    money: terms.money,
    left: null,
    between: null,
    trader: { made: null, onYourMoney: null },
    inBitcoin: null,
    steps: [],
    began: null,
    paid: null,
    orders: null,
    guessed: null,
    worstFall: null,
    worstFallAtMost: null,
    stoppedAt: null,
    delays: [],
    starts: [],
    enough: null,
    worth: [],
    assumed: [],
    unknown: [],
  };
}

export interface Rests {
  readonly tape: Tape;
  readonly terms: Terms;
  readonly sum: SumTerms;
  readonly gapsUnknown: number;
  /** Bitcoin's hours over the whole time, whether the trader traded it or not. */
  readonly bitcoin: readonly BarReading[];
}

/** Bought at the start and left alone: what it was worth at a moment. */
function bitcoinAt({ fromMs }: Answer, { sum, bitcoin }: Rests): (atMs: number) => Amount | null {
  // The hour that ends at that moment. An older one would be the price of another day.
  const closes = new Map(bitcoin.map(([openMs, , , , close]) => [openMs + HOUR_MS, close]));
  const at = (ms: number): Amount => parseAmount(closes.get(ms) ?? '0');
  const start = at(fromMs);
  return (atMs) => {
    const now = at(atMs);
    return start && now ? (sum.money * now) / start : null;
  };
}
const inBitcoin = (got: Answer, rests: Rests): Amount | null => bitcoinAt(got, rests)(got.untilMs);

/** What their own trades already tell, before a single price of that time is read. It is the same as in the answer that follows. */
export function soFarOf(reading: AccountReading, terms: SumTerms): SoFar {
  const { tape } = tapeOf(reading, [], new Map());
  const from = countedFrom(tape, terms);
  // Whoever trades ten thousand times within the hour is known only from this hour on, which has no end yet.
  const until = from < terms.untilMs ? terms.untilMs : Infinity;
  const inside = tape.fills.filter(({ atMs }) => atMs >= from && atMs < until);
  const last = inside.at(-1);
  return {
    from: new Date(from).toISOString(),
    trades: inside.length,
    markets: new Set(inside.map(({ coin }) => coin)).size,
    lastTradeAt: last ? new Date(last.atMs).toISOString() : null,
    trader: theirs(madeOf(tape, from, terms.untilMs), terms).trader,
  };
}
const theirs = (made: Amount | null, { money }: Pick<SumTerms, 'money'>) => {
  const onYourMoney = made === null ? null : mul(money, made, 'floor');
  return {
    onYourMoney,
    trader: { made: made === null ? null : formatAmount(made), onYourMoney: onYourMoney === null ? null : formatAmount(onYourMoney) },
  };
};

export function says(got: Answer, rests: Rests, steps: FollowAnswer['steps']): string[] {
  const { sum, terms } = rests;
  const { follower, between, theyMade, starts, guessed } = got;
  const { money } = sum;
  // Named only where it changes the answer.
  const isGuess = guessed !== null && dollars(guessed.otherLeft) !== dollars(follower.left);
  const days = Math.round((got.untilMs - got.fromMs) / DAY_MS);
  const out: string[] = [];
  const start = `Following them with ${dollars(money)} for ${many(days, 'day')} would have left you`;
  if (got.verdict === 'unclear')
    out.push(
      `${start} between ${dollars(between.least)} and ${dollars(between.most)} after costs. ${isGuess ? 'The delay, and how much money they had when they traded, decide' : 'The delay alone decides'} whether that is a gain.`,
    );
  else
    out.push(
      `${start} ${dollars(follower.left)} after costs, and between ${dollars(between.least)} and ${dollars(between.most)} depending on what the price did in the ${terms.delaySeconds === 0 ? 'same moment' : seconds(terms.delaySeconds).replace(/^1 /, '')} before your order${isGuess ? ' and on how much money they had when they traded, which nobody knows for sure' : ''}.`,
    );
  if (got.few) out.push(`That rests on only ${many(follower.closed, 'finished trade')}. It may just as well be luck.`);
  if (theyMade !== null)
    out.push(
      theyMade >= ZERO
        ? `They themselves made ${percent(theyMade)}, which is ${dollars(mul(money, theyMade, 'floor'))} on your money.`
        : `They themselves lost ${percent(-theyMade)}, which is ${dollars(-mul(money, theyMade, 'floor'))} on your money.`,
    );
  const instead = inBitcoin(got, rests);
  if (instead !== null) out.push(`The same money in Bitcoin, bought once and left alone, would have become ${dollars(instead)}.`);
  // What makes the two results differ the most, down and up. A cent of a hundred dollars explains nothing.
  const by = steps.map(({ step, amount }) => ({ step, amount: parseAmount(amount) })).sort((a, b) => (a.amount < b.amount ? -1 : 1));
  // A cost spares nobody anything: where it seems to, it only moved the day on which the loss limit ended it.
  const [took, spared] = [by[0], by.filter(({ step }) => SPARES[step] !== undefined).at(-1)];
  // Then the amounts between the two results only say how the way was cut, and this is what matters.
  if (got.theirTrades <= ZERO) out.push('Copied one to one and without your limits, their trades would have used up all your money.');
  else {
    if (took && -took.amount * 100n > money)
      out.push(`What took the most on the way to you: ${TAKES[took.step]}, ${dollars(-took.amount)}.`);
    if (spared && spared.amount * 100n > money) out.push(`What spared you the most: ${SPARES[spared.step]}, ${dollars(spared.amount)}.`);
  }
  if (follower.stoppedAtMs !== null) out.push(`Your loss limit would have ended it on ${day(follower.stoppedAtMs)}.`);
  if (starts.length > 0) {
    const won = starts.filter(({ left }) => left > money).length;
    out.push(
      `Begun on ${starts.length} different days of that time, ${won === 0 ? 'none' : won} would have left you with more than you had.`,
    );
  }
  const [fell, atMost] = [percentLost(follower.worstFall), percentLost(follower.worstFallInside)];
  out.push(
    `On the way you would have been down ${fell} from the highest point${fell === atMost ? '' : `, and for a moment perhaps ${atMost}`}.`,
  );
  return out;
}

function assumed({ sum, terms, tape }: Rests): FollowAnswer['assumed'] {
  const gaps = [...tape.markets.values()].map(({ gapBps }) => gapBps);
  const fees = [...tape.markets.values()].map(({ exchangeFeeBps }) => exchangeFeeBps);
  const range = (all: readonly Amount[]): string => {
    const [least, most] = [all.reduce((a, b) => (a < b ? a : b), all[0] ?? ZERO), all.reduce((a, b) => (a > b ? a : b), ZERO)];
    const text = (bps: Amount) => {
      const rounded = ((bps + SCALE / 20_000n) * 10_000n) / SCALE;
      return `${rounded / 1_000_000n}.${String(rounded % 1_000_000n)
        .padStart(6, '0')
        .slice(0, 3)}%`;
    };
    return least === most ? text(most) : `${text(least)} to ${text(most)}`;
  };
  return [
    {
      what: 'delay',
      value: String(terms.delaySeconds),
      words: `Each of your orders is filled ${seconds(terms.delaySeconds)} after theirs.`,
    },
    {
      what: 'price_after_delay',
      value: 'between two known prices',
      words:
        'The price after the delay lies on the line between their price and the next one that is known: a minute later in the last days, up to an hour later for older trades. The worse end moves every price against you by as much as the market usually moved in that time.',
    },
    {
      what: 'gap',
      value: range(gaps),
      words:
        'You buy and sell at once, so each order costs half the gap between buyers and sellers. It is as wide as when we last looked, at most six hours ago.',
    },
    {
      what: 'exchange_fee',
      value: range(fees),
      words: 'You pay the exchange’s fee of somebody who trades at once and has traded little before.',
    },
    { what: 'app_fee', value: range([sum.appFeeBps]), words: 'Our fee comes on top of it.' },
    {
      what: 'smallest_order',
      value: SMALLEST_ORDER,
      words: `The exchange takes no order below $${SMALLEST_ORDER}, unless it closes the whole position. What is too small waits until it is large enough.`,
    },
    {
      what: 'share',
      value: terms.share,
      words: 'Each new position gets the same part of your money as of theirs, by all the money they had there at that time.',
    },
    {
      what: 'limits',
      value: `${terms.mostPerMarket} / ${terms.mostLeverage} / ${terms.mostLoss}`,
      words: `At most ${terms.mostPerMarket} times your money in one market and ${terms.mostLeverage} times in all${terms.mostLoss === '1' ? '' : `, and it ends when ${percent(sum.mostLoss)} of your money is lost`}.`,
    },
    {
      what: 'at_start',
      value: terms.atStart,
      words:
        terms.atStart === 'leave'
          ? 'What they held before you came is left alone until they are out of it.'
          : 'You join what they held at the price of that hour.',
    },
    { what: 'closed_at_end', value: 'yes', words: 'What is still open at the end is closed at the last price, with its costs.' },
    {
      what: 'loss_looked_at_hourly',
      value: String(HOUR_MS / 1_000),
      words: 'Your loss is looked at once an hour, so a fast fall can go past the limit.',
    },
  ];
}

type Unknown = FollowAnswer['unknown'][number];
/** Nobody can know these about anybody. */
const NEVER_KNOWN: readonly Unknown[] = [
  { what: 'future', count: null, words: 'All of this has already happened. It doesn’t say what comes next.' },
  {
    what: 'other_accounts',
    count: null,
    words: 'Whether they trade with other accounts or on other exchanges. A trade here can be the other half of one there.',
  },
  { what: 'reasons', count: null, words: 'Why they trade. They haven’t agreed to anything and don’t know that somebody follows.' },
  {
    what: 'depth',
    count: null,
    words: 'How much was on offer. A large order, or many people who follow the same trader at once, gets a worse price than this.',
  },
];
const cutOff = (fromMs: number, sum: Pick<SumTerms, 'fromMs'>): Unknown | false =>
  fromMs > sum.fromMs && {
    what: 'history_cut',
    count: null,
    words: `The exchange no longer tells of trades before ${day(fromMs)}, so it begins there.`,
  };
/** Whether there is a trader at this address about whom anything can be told. */
export const isTold = ({ role, fills, worth }: AccountReading): boolean => role === 'account' && (fills.length > 0 || worth.length > 0);
/** The answer about somebody of whom their trades and their money alone say that there is none. Null: there may be one. */
export function settledAnswer(reading: AccountReading, terms: Terms, sum: SumTerms): FollowAnswer | null {
  if (!isTold(reading)) return cannotAnswer(reading.role === 'trading key' ? 'trading_key' : 'never_used', terms, sum);
  const { tape } = tapeOf(reading, [], new Map());
  const cannot = settledBy(tape, sum);
  if (cannot === null) return null;
  const fromMs = countedFrom(tape, sum);
  const cut = cutOff(fromMs, sum);
  return { ...cannotAnswer(cannot, terms, { fromMs, untilMs: sum.untilMs }), unknown: [...NEVER_KNOWN, ...(cut ? [cut] : [])] };
}

function unknown(got: Answer, { tape, sum, gapsUnknown }: Rests): FollowAnswer['unknown'] {
  const { follower, leftOut } = got;
  const priced = [...follower.pricedBy].reduce((all, [, n]) => all + n, 0);
  const coarse = [...follower.pricedBy].reduce((all, [barMs, n]) => (barMs >= HOUR_MS / 4 ? all + n : all), 0);
  const out: (Unknown | false)[] = [
    ...NEVER_KNOWN,
    got.few && {
      what: 'few_trades',
      count: follower.closed,
      words: `Whether they are good or lucky: fewer than ${FEW_CLOSED} finished trades can’t tell.`,
    },
    leftOut.trades > 0 && {
      what: 'markets_left_out',
      count: leftOut.trades,
      words: `${many(leftOut.trades, 'trade')} on ${many(leftOut.coins, 'market')} are left out, because nobody can follow them here or because they are too small to change the answer: ${percent(leftOut.ofDollars === ZERO ? ZERO : (leftOut.dollars * SCALE) / leftOut.ofDollars)} of all they traded.`,
    },
    cutOff(got.fromMs, sum),
    got.holes > 0 && {
      what: 'missing_trades',
      count: got.holes,
      words: `${many(got.holes, 'time')} their position changed without a trade that the exchange tells of.`,
    },
    coarse > 0 && {
      what: 'coarse_prices',
      count: coarse,
      words: `For ${coarse} of ${many(priced, 'order')} only the prices of each quarter of an hour or hour are left.`,
    },
    (follower.pricedBy.get(0) ?? 0) > 0 && {
      what: 'no_price',
      count: follower.pricedBy.get(0) ?? 0,
      words: `For ${many(follower.pricedBy.get(0) ?? 0, 'order')} no price of that time is left, and their own price stands.`,
    },
    gapsUnknown > 0 && {
      what: 'gap_unknown',
      count: gapsUnknown,
      words: `${many(gapsUnknown, 'market')} had no live prices, so the widest gap of the others counts there.`,
    },
    (tape.funding === null || follower.fundingUnknown > 0) && {
      what: 'funding',
      count: follower.fundingUnknown,
      words: `What holding cost isn’t known for ${many(follower.fundingUnknown, 'hour')}, and counts as nothing.`,
    },
    got.guessed !== null && {
      what: 'their_money',
      count: got.guessed.positions,
      words: `How much money they had when they opened ${many(got.guessed.positions, 'position')}: money came or left, and nothing says when. The other possible amount would have left you ${dollars(got.guessed.otherLeft)}.`,
    },
    got.cannot === null && {
      what: 'falls_between',
      count: null,
      words: `How deep you were down between two looks. We look every hour, after every order and after every payment. With every price in between at its worst at once it was ${percentLost(follower.worstFallInside)}.`,
    },
    got.theyMade === null && {
      what: 'their_result',
      count: null,
      words: 'What they made themselves: the exchange’s record doesn’t tell it for this time.',
    },
  ];
  return out.filter((one) => one !== false);
}

const told = (value: Amount | null): string | null => (value === null ? null : formatAmount(value));

/** The answer as it leaves the service. The sum decides, and here nothing is worked out but the first step and the words. */
export function answerOf(got: Answer, rests: Rests): FollowAnswer {
  const { sum, terms } = rests;
  if (got.cannot !== null) return { ...cannotAnswer(got.cannot, terms, got), unknown: unknown(got, rests) };
  const { follower, between, theyMade } = got;
  const { onYourMoney, trader } = theirs(theyMade, sum);
  const instead = bitcoinAt(got, rests);
  const steps: FollowAnswer['steps'] = [
    ...(onYourMoney === null ? [] : [{ step: 'not_followed' as const, amount: formatAmount(got.theirTrades - sum.money - onYourMoney) }]),
    ...got.steps.map(({ step, amount }) => ({ step: NAMES[step], amount: formatAmount(amount) })),
  ];
  return {
    from: new Date(got.fromMs).toISOString(),
    until: new Date(got.untilMs).toISOString(),
    verdict: got.verdict,
    cannot: null,
    says: says(got, rests, steps),
    money: terms.money,
    left: formatAmount(follower.left),
    between: { least: formatAmount(between.least), most: formatAmount(between.most) },
    trader,
    inBitcoin: told(instead(got.untilMs)),
    steps,
    began: formatAmount(onYourMoney === null ? got.theirTrades : sum.money + onYourMoney),
    paid: {
      exchangeFees: formatAmount(follower.lines.exchangeFees),
      appFees: formatAmount(follower.lines.appFees),
      funding: formatAmount(follower.lines.funding),
    },
    orders: {
      sent: follower.orders,
      dollars: formatAmount(follower.traded),
      closed: follower.closed,
      closedWithGain: follower.closedWithGain,
      tooSmall: follower.tooSmall,
      limited: follower.limited,
    },
    guessed: got.guessed === null ? null : { positions: got.guessed.positions, otherLeft: formatAmount(got.guessed.otherLeft) },
    worstFall: formatAmount(follower.worstFall),
    worstFallAtMost: formatAmount(follower.worstFallInside),
    stoppedAt: follower.stoppedAtMs === null ? null : new Date(follower.stoppedAtMs).toISOString(),
    delays: got.delays.map(({ delayMs, left, least }) => ({
      seconds: delayMs / 1_000,
      left: formatAmount(left),
      least: formatAmount(least),
    })),
    starts: got.starts.map(({ fromMs, left }) => ({ from: new Date(fromMs).toISOString(), left: formatAmount(left) })),
    enough: got.enough === null ? null : formatAmount(abs(got.enough)),
    worth: follower.days.map(({ atMs, worth }) => ({
      at: new Date(atMs).toISOString(),
      dollars: formatAmount(worth),
      bitcoin: told(instead(atMs)),
    })),
    assumed: assumed(rests),
    unknown: unknown(got, rests),
  };
}
