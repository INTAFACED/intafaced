import type { FollowAnswer, SoFar, Terms } from '@intafaced/follow-contract';
import {
  BEARS_MOST,
  countedFrom,
  DAY_MS,
  FEW_CLOSED,
  HOUR_MS,
  LEVERAGE_MOST,
  madeOf,
  settledBy,
  type Answer,
  type LeftOut,
  type Step,
  type Unsure,
  type Tape,
  type Terms as SumTerms,
} from '@intafaced/follow-sum';
import type { AccountReading, BarReading } from './source.js';
import { MARKETS_MOST, sharpestOf, tapeOf } from './tape.js';
import { abs, formatAmount, mul, parseAmount, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';

/** Hyperliquid takes no order below this, unless it closes a whole position (`MIN_ORDER_NOTIONAL` in packages/venue-practice). */
export const SMALLEST_ORDER = '10';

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
  stop: terms.stop === undefined ? null : parseAmount(terms.stop),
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
/** The same for what was lost or paid, told without a sign: never shown smaller than it was. */
export const dollarsLost = (value: Amount): string => dollars(value + ((SCALE / 100n - (value % (SCALE / 100n))) % (SCALE / 100n)));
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

type Unknown = FollowAnswer['unknown'][number];
const CANNOT: Readonly<Record<NonNullable<FollowAnswer['cannot']>, string>> = {
  never_used: 'Nobody has ever traded with this address there.',
  trading_key: 'This address is a key that trades for another account. Paste the address of that account.',
  vault:
    'This is a vault: the money in it belongs to many people, so it doesn’t say how large your trades would have been. Paste the address of a person who trades.',
  no_trades: 'They made no trade in this time.',
  no_worth: 'The exchange doesn’t say how much money they had, so nobody can say how large your trades would have been.',
  too_little_known:
    'They trade so often that your orders would always come too late. The exchange itself keeps less than two weeks of what they did.',
  missing_trades: 'Too many of their trades are missing from what the exchange still tells.',
  market_gone:
    'Too much of what they traded was on markets the exchange has closed since, and nobody can work out any more how that would have ended for you.',
  no_prices: 'For too much of that time the prices are gone.',
  no_funding: 'What holding their positions cost isn’t known for too much of that time.',
  not_here: 'They trade on markets that can’t be traded here, so no order of yours could have followed them.',
  too_few_followed: 'None of their trades could have been copied with this much money and these limits.',
  too_many_markets: `They trade on more than ${MARKETS_MOST} markets. Without all of them the answer would be wrong, and reading them takes too long.`,
  source_wrong: 'What the exchange told of them doesn’t fit together.',
};
/** That is no missing answer: it is one. */
const NOT_TO_BE_FOLLOWED: ReadonlySet<NonNullable<FollowAnswer['cannot']>> = new Set(['too_little_known', 'not_here']);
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
/** Whoever trades as large as the trader has set no limits of their own, so what held them back isn't called that. */
function limitsOf(
  { limited, stopped, stoppedAtMs }: Answer['follower'],
  { mostPerMarket, stop }: Pick<Rests['sum'], 'mostPerMarket' | 'stop'>,
): string {
  if (mostPerMarket < LEVERAGE_MOST * SCALE) return TAKES.limits;
  const own = [...(stopped > 0 ? ['your stops'] : []), ...(stoppedAtMs === null ? [] : ['your loss limit'])];
  const all =
    limited > 0 || own.length === 0 ? [stop ? 'trading without borrowed money' : 'the most the exchange lets you hold', ...own] : own;
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}
const NAMES = {
  start: 'start',
  small: 'small',
  limits: 'limits',
  later: 'later',
  gap: 'gap',
  exchangeFee: 'exchange_fee',
  appFee: 'app_fee',
} as const satisfies Record<Step, FollowAnswer['steps'][number]['step']>;

/** After their first sentence these go on about the two ends, or about what would have been left. */
const TELLS_OF_ENDS: ReadonlySet<Unknown['what']> = new Set(['forced', 'stop', 'funding', 'own_margin', 'their_money']);
/**
 * The notes of an answer that nobody can say. It has no ends and no fall, so no note may name one: such a figure rests on the very guess that was
 * refused. Kept answers still have them, so they go through here as well.
 */
export const notesWithoutEnds = (notes: readonly Unknown[]): Unknown[] =>
  notes
    .filter(({ what }) => what !== 'falls_between')
    .map((note) => (TELLS_OF_ENDS.has(note.what) ? { ...note, words: note.words.replace(/(?<=\.) .*$/s, '') } : note));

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
    unsure: [],
    says: [
      NOT_TO_BE_FOLLOWED.has(cannot) ? 'You can’t follow them.' : 'Nobody can say what following them would have left you.',
      CANNOT[cannot],
    ],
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
    forcedAt: null,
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
  readonly reading: AccountReading;
  readonly terms: Terms;
  readonly sum: SumTerms;
  readonly gapsUnknown: number;
  /** Markets where a stop as far away as theirs wouldn't hold. */
  readonly stopFails: ReadonlySet<string>;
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
  const { tape } = tapeOf(reading, { markets: [], bars: new Map(), stop: null });
  const from = countedFrom(tape, terms);
  // Whoever trades ten thousand times within the hour is known only from this hour on, which has no end yet.
  const until = from < terms.untilMs ? terms.untilMs : Infinity;
  const inside = tape.fills.filter(({ atMs }) => atMs >= from && atMs < until);
  const last = inside.at(-1);
  // Nobody can say what following them would have left, and still the exchange says what they made themselves, over all of the time.
  const madeSince = settledBy(tape, terms) === 'too_little_known' ? terms.fromMs : from;
  return {
    from: new Date(from).toISOString(),
    trades: inside.length,
    markets: new Set(inside.map(({ coin }) => coin)).size,
    lastTradeAt: last ? new Date(last.atMs).toISOString() : null,
    trader: theirs(madeOf(tape, madeSince, terms.untilMs), terms).trader,
    madeSince: new Date(madeSince).toISOString(),
  };
}
const theirs = (made: Amount | null, { money }: Pick<SumTerms, 'money'>) => {
  const onYourMoney = made === null ? null : mul(money, made, 'floor');
  return {
    onYourMoney,
    trader: { made: made === null ? null : formatAmount(made), onYourMoney: onYourMoney === null ? null : formatAmount(onYourMoney) },
  };
};

const WHY: Readonly<Record<Unsure, string>> = {
  forced: 'the exchange may have closed everything by force on the way',
  stop: 'nobody knows whether the price reached one of your stops',
  funding: 'what holding cost isn’t known for all of it',
  market_gone: 'a part of it was on markets the exchange has closed since',
  left_out: 'a part of what they traded is where nobody can follow here',
  own_margin: 'on some of their markets a single position can be closed by force alone',
  missing_trades: 'some of their trades are missing',
  no_price: 'for some orders no price of that moment is left',
  prices_end: 'the last prices are missing',
  their_money: 'nobody knows how much money stood behind some of their trades',
  other_accounts: 'they trade with other accounts beside this one',
  few_trades: 'so few finished trades may just as well be luck',
};
/** A part as percent, to the hundredth, cut toward zero: a gain never bears more than it is said to. */
function fine(bps: Amount): string {
  const size = (bps < ZERO ? -bps : bps) / SCALE;
  return size === 0n
    ? '0.01%'
    : `${size / 100n}${
        size % 100n === 0n
          ? ''
          : `.${String(size % 100n)
              .padStart(2, '0')
              .replace(/0$/, '')}`
      }%`;
}
/** What their own prices would have left, and in the same breath how little of that a later one leaves: never the first half alone. */
export function atTheirsWords({ atTheirs }: Pick<Answer, 'atTheirs'>, money: Amount): string {
  const { least, most, bearsBps } = atTheirs;
  const [mine, ends] = [
    `your ${dollars(money)} would have become`,
    dollars(least) === dollars(most) ? dollars(least) : `${dollars(least)} to ${dollars(most)}`,
  ];
  if (bearsBps !== null) {
    const much = bearsBps < SCALE ? `less than ${fine(bearsBps)}` : fine(bearsBps);
    return `At their exact prices ${mine} ${ends}. ${
      bearsBps >= BEARS_MOST
        ? `A part of that gain is left even if your prices, in and out, are ${much} worse on average.`
        : `That gain is gone if your prices, in and out, are ${much} worse on average.`
    }`;
  }
  return most < money
    ? `Already a loss at their exact prices: ${mine} ${ends}. Being quicker wouldn’t have saved it.`
    : `Even at their exact prices nobody can say whether it was a gain: ${mine} ${ends}.`;
}
/** Null: nothing was measured, or it moved by less than anybody could read. */
export function laterWords({ later, atTheirs }: Pick<Answer, 'later' | 'atTheirs'>): string | null {
  if (later === null) return null;
  const { orders, fromMs, seconds: after, worseBps } = later;
  const moved =
    abs(worseBps) < SCALE
      ? 'the same to a hundredth of a percent'
      : `${worseBps > ZERO ? percentUp(worseBps) : fine(worseBps)} ${worseBps > ZERO ? 'worse' : 'better'} for you`;
  const { bearsBps } = atTheirs;
  const beside =
    bearsBps === null || worseBps < SCALE
      ? ''
      : worseBps < bearsBps
        ? ' That is less than the gain can bear.'
        : ' That is more than the gain can bear.';
  return `In their last ${many(orders, 'trade')}, since ${day(fromMs)}, the price ${after < 90 ? seconds(after) : `about ${many(Math.round(after / 60), 'minute')}`} later was ${moved} on average.${beside}`;
}
/** What stands against somebody is never cut to less. */
const percentUp = (bps: Amount): string => fine(((bps + SCALE - 1n) / SCALE) * SCALE);
export function says(got: Answer, rests: Rests, steps: FollowAnswer['steps']): string[] {
  const { sum } = rests;
  const { follower, between, theyMade, starts, guessed, unsure } = got;
  const { money } = sum;
  // Named only where it changes the answer.
  const isGuess = guessed !== null && dollars(guessed.otherLeft) !== dollars(follower.left);
  const days = Math.round((got.untilMs - got.fromMs) / DAY_MS);
  const out: string[] = [];
  // A gain on a handful of trades is no news. That there are so few is.
  /** The price of a moment decides it, and what is left of that is a bar of an hour. So what is known better comes first. */
  const isOpen = between.least <= money && between.most >= money;
  const isLuck = got.few && (between.least > money || (isOpen && got.atTheirs.least > money));
  const few = `That rests on only ${many(follower.closed, 'finished trade')}. It may just as well be luck.`;
  if (isLuck) out.push(`Too few trades to tell: ${many(follower.closed, 'finished trade')} may just as well be luck.`);
  const start = `Following them ${sum.delayMs ? `${seconds(sum.delayMs / 1_000)} later` : 'at once'} with ${dollars(money)} for ${many(days, 'day')} would have left you`;
  // Where money is left at worst, only a single position can have been closed, and the markets where that can happen are no second reason.
  const isOneForced = follower.forcedAtMs === null && unsure.includes('forced') && between.least > ZERO;
  const why = unsure
    .filter((one) => (one !== 'few_trades' || !isLuck) && !(isOneForced && one === 'own_margin'))
    .map((one) => (isOneForced && one === 'forced' ? 'the exchange may have closed a position by force on the way' : WHY[one]));
  // All of them stand in `unknown`. A sentence with six reasons in it is read by nobody.
  const because = `${why.slice(0, 2).join(', and because ')}${why.length > 2 ? `, and for ${many(why.length - 2, 'more reason')}` : ''}`;
  const ends = `${start} between ${dollars(between.least)} and ${dollars(between.most)} after costs`;
  if (isOpen) out.push(atTheirsWords(got, money));
  if (got.verdict === 'unclear')
    out.push(
      unsure.length === 0
        ? `${ends}. The delay alone decides whether that is a gain.`
        : why.length === 0
          ? `${ends} by what is known.`
          : `${ends} by what is known. Nobody can say for sure, because ${because}.`,
    );
  else
    out.push(
      `${start} ${dollars(follower.left)} after costs, and between ${dollars(between.least)} and ${dollars(between.most)} by the worst and the best price each of your orders can have got${isGuess ? ' and by how much money stood behind their trades, which nobody knows for sure' : ''}.`,
    );
  if (!isOpen) out.push(atTheirsWords(got, money));
  const cost = laterWords(got);
  if (cost !== null) out.push(cost);
  if (got.few && !isLuck) out.push(few);
  if (theyMade !== null)
    out.push(
      theyMade >= ZERO
        ? `They themselves made ${percent(theyMade)}, which is ${dollars(mul(money, theyMade, 'floor'))} on your money.`
        : `They themselves lost ${percentLost(-theyMade)}, which is ${dollarsLost(-mul(money, theyMade, 'floor'))} on your money.`,
    );
  const instead = inBitcoin(got, rests);
  if (instead !== null) out.push(`The same money in Bitcoin, bought once and left alone, would have become ${dollars(instead)}.`);
  // What makes the two results differ the most, down and up. A cent of a hundred dollars explains nothing.
  const by = steps.map(({ step, amount }) => ({ step, amount: parseAmount(amount) })).sort((a, b) => (a.amount < b.amount ? -1 : 1));
  // A cost spares nobody anything: where it seems to, it only moved the day on which the loss limit ended it.
  const [took, spared] = [by[0], by.filter(({ step }) => SPARES[step] !== undefined).at(-1)];
  // Then the amounts between the two results only say how the way was cut, and this is what matters.
  const named = (step: (typeof by)[number]['step'], names: Readonly<Partial<typeof TAKES>>): string | undefined =>
    step === 'limits' ? limitsOf(follower, sum) : names[step];
  if (got.theirTrades <= ZERO) out.push('Copied one to one and without your limits, their trades would have used up all your money.');
  else {
    if (took && -took.amount * 100n > money)
      out.push(`What took the most on the way to you: ${named(took.step, TAKES)}, ${dollarsLost(-took.amount)}.`);
    if (spared && spared.amount * 100n > money)
      out.push(`What spared you the most: ${named(spared.step, SPARES)}, ${dollars(spared.amount)}.`);
  }
  if (follower.stopped > 0)
    out.push(
      `Your stops would${unsure.includes('stop') ? ' most likely' : ''} have closed ${many(follower.stopped, 'position')} before they did.`,
    );
  if (follower.forcedAtMs !== null)
    out.push(
      `On ${day(follower.forcedAtMs)} the exchange would${between.most > ZERO ? ' most likely' : ''} have closed everything by force, because too little of your money was left behind it.`,
    );
  if (follower.stoppedAtMs !== null) {
    // Where the better end lies above what the limit leaves, it didn't come to that there.
    const isSure = between.most <= money - mul(money, sum.mostLoss, 'floor');
    out.push(`Your loss limit would${isSure ? '' : ' most likely'} have ended it on ${day(follower.stoppedAtMs)}.`);
  }
  if (starts.length > 0) {
    const won = starts.filter(({ isGain }) => isGain).length;
    // One that ends above by all that is known, and isn't sure, is neither a won day nor a lost one.
    const known = starts.filter(({ least }) => least > money).length;
    out.push(
      known > won
        ? `Begun on ${starts.length} different days of that time, ${known} would have left you with more than you had by what is known, and ${won === 0 ? 'none' : `only ${won}`} of them surely.`
        : `Begun on ${starts.length} different days of that time, ${won === 0 ? 'none' : won} would surely have left you with more than you had.`,
    );
  }
  const [fell, atMost] = [percentLost(follower.worstFall), percentLost(follower.worstFallInside)];
  out.push(
    `On the way you would have been down ${fell} from the highest point${fell === atMost ? '' : `, and for a moment perhaps ${atMost}`}.`,
  );
  return out;
}

const times = (value: string): string => (value === '1' ? 'all your money' : `${value} times your money`);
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
        'The price after the delay lies on the line between their price and the next one that is known: a minute later in the last days, up to an hour later for older trades. The two ends take the worst and the best price of that minute or hour for every single order.',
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
      words: `The exchange takes no order below $${SMALLEST_ORDER}, unless it closes the whole position. A long with a stop needs a little more, so that its stop is still large enough when the price has fallen. What is too small waits until it is large enough.`,
    },
    {
      what: 'share',
      value: terms.share,
      words: 'Each new position gets the same part of your money as of theirs, by the money that stood behind their futures at that time.',
    },
    {
      what: 'limits',
      value: `${terms.mostPerMarket} / ${terms.mostLeverage} / ${terms.mostLoss}`,
      words: `${sum.stop ? 'Your copy trades without borrowed money: all that is open never comes to more than your own. ' : ''}At most ${times(terms.mostPerMarket)} in one market and ${times(terms.mostLeverage)} in all${terms.mostLoss === '1' ? '' : `, and it ends when ${percent(sum.mostLoss)} of your money is lost`}.`,
    },
    ...(sum.stop
      ? [
          {
            what: 'stop' as const,
            value: String(terms.stop),
            words: `Each order that opens or adds has a stop ${percent(sum.stop)} away from its price. It fills there, or at the first price beyond it, and that position is left alone until they are out of it. All stops together stay inside your loss limit, so some orders come out smaller. Coins that the exchange lends less than five times the money for, or where each trade stands alone, are left out. The exchange goes by its own price for that, which can differ a little from the prices people paid.`,
          },
        ]
      : []),
    {
      what: 'at_start',
      value: terms.atStart,
      words:
        terms.atStart === 'leave'
          ? 'What they held before you came is left alone until they are out of it.'
          : 'You join what they held at the price of that hour.',
    },
    {
      what: 'holding_cost',
      value: 'yes',
      words:
        'Holding costs you what it cost them in the same hour, by your size. Where that isn’t told, the exchange’s public rate of that hour counts.',
    },
    { what: 'closed_at_end', value: 'yes', words: 'What is still open at the end is closed at the last price, with its costs.' },
    {
      what: 'by_force',
      value: 'yes',
      words:
        'Once too little money is left behind your positions, the exchange closes all of them, by its rules of today. All your money there stands behind each of them, but for markets where a position has money of its own: there the lower end counts the least the exchange takes.',
    },
    {
      what: 'loss_looked_at_hourly',
      value: String(HOUR_MS / 1_000),
      words: 'Your loss is looked at once an hour, so a fast fall can go past the limit.',
    },
  ];
}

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
/** Where too little is left the answer itself says so, and the oldest trade that was read isn't always the oldest one that is told. */
const cutOff = ({ fromMs, cannot }: Pick<Answer, 'fromMs' | 'cannot'>, sum: Pick<SumTerms, 'fromMs'>): Unknown | false =>
  cannot !== 'too_little_known' &&
  fromMs > sum.fromMs && {
    what: 'history_cut',
    count: null,
    words: `The exchange no longer tells of trades before ${day(fromMs)}, so it begins there.`,
  };
/** Whether there is a trader at this address about whom anything can be told. */
export const isTold = ({ role, fills, worth }: AccountReading): boolean =>
  (role === 'account' || role === 'sub-account') && (fills.length > 0 || worth.length > 0);
/** Whether the same person has other accounts there, so that what is seen here may be only one half of something. */
export const hasOthers = ({ role, others }: AccountReading): boolean => role === 'sub-account' || others > 0;
/** Where they do trade, for an address that is quiet. */
const elsewhereIn = ({ elsewhere }: AccountReading): Pick<FollowAnswer, 'elsewhere'> =>
  elsewhere.length > 0
    ? { elsewhere: elsewhere.map(({ address, lastTradeAtMs }) => ({ address, lastTradeAt: new Date(lastTradeAtMs).toISOString() })) }
    : {};
const NOBODY = { 'trading key': 'trading_key', vault: 'vault' } as const;
/** The answer about somebody of whom their trades and their money alone say that there is none. Null: there may be one. */
export function settledAnswer(reading: AccountReading, terms: Terms, sum: SumTerms): FollowAnswer | null {
  if (!isTold(reading)) {
    const why = reading.role === 'trading key' || reading.role === 'vault' ? NOBODY[reading.role] : 'never_used';
    return { ...cannotAnswer(why, terms, sum), ...elsewhereIn(reading) };
  }
  const { tape } = tapeOf(reading, { markets: [], bars: new Map(), stop: null });
  const cannot = settledBy(tape, sum);
  if (cannot === null) return null;
  const fromMs = countedFrom(tape, sum);
  const cut = cutOff({ fromMs, cannot }, sum);
  return {
    ...cannotAnswer(cannot, terms, { fromMs, untilMs: sum.untilMs }),
    ...elsewhereIn(reading),
    unknown: [...NEVER_KNOWN, ...(cut ? [cut] : [])],
  };
}

const share = ({ dollars, ofDollars }: LeftOut): string => percent(ofDollars === ZERO ? ZERO : (dollars * SCALE) / ofDollars);
function unknown(got: Answer, { reading, sum, gapsUnknown, stopFails }: Rests): FollowAnswer['unknown'] {
  const { follower, gone } = got;
  // Those of them that nobody could have followed here then either.
  const leftOut = {
    ...got.leftOut,
    coins: got.leftOut.coins - gone.coins,
    trades: got.leftOut.trades - gone.trades,
    dollars: got.leftOut.dollars - gone.dollars,
  };
  const isUnsure = (why: Unsure): boolean => got.unsure.includes(why);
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
      words: `${many(leftOut.trades, 'trade')} on ${many(leftOut.coins, 'market')} are left out, because nobody can follow them here${stopFails.size > 0 ? ` (on ${[...stopFails].slice(0, 3).join(', ')}${stopFails.size > 3 ? ` and ${stopFails.size - 3} more` : ''} the exchange would close a trade by force before your stop is met)` : ''} or because they are too small to change the answer: ${share(leftOut)} of all they traded.`,
    },
    gone.trades > 0 && {
      what: 'market_gone',
      count: gone.trades,
      words: `${many(gone.trades, 'trade')} on ${many(gone.coins, 'market')} the exchange has closed since: ${share(gone)} of all they traded. You would have made them too, and nobody can work out any more how they ended.`,
    },
    isUnsure('forced') && {
      what: 'forced',
      count: null,
      words:
        follower.forcedAtMs === null && got.between.least > ZERO
          ? 'Whether the exchange closed a position by force on the way. With the worst prices of an hour too little of its own money was left, and the lower end counts that.'
          : follower.forcedAtMs === null
            ? 'Whether the exchange closed everything by force on the way. With the worst prices of an hour all at once too little money was left, so the lower end is nothing.'
            : 'How much stays when the exchange closes everything by force. At worst it is nothing.',
    },
    isUnsure('stop') && {
      what: 'stop',
      count: follower.stoppedPerhaps || null,
      words:
        'Whether the price reached a stop of yours while it was there. Only the lowest and the highest price of that hour are left, so the two ends count both.',
    },
    isUnsure('other_accounts') && {
      what: 'sub_accounts',
      count: reading.others || null,
      words:
        reading.role === 'sub-account'
          ? 'What they do with their other accounts: this one is one of several of the same person. A trade here can be the other half of one there.'
          : `What they do with their other accounts: they have ${many(reading.others, 'sub-account')} beside this one. A trade here can be the other half of one there.`,
    },
    follower.closedUnpriced > 0 && {
      what: 'prices_end',
      count: follower.closedUnpriced,
      words: `For ${many(follower.closedUnpriced, 'position')} the last prices are missing, so ${follower.closedUnpriced === 1 ? 'it was' : 'they were'} closed at an older one.`,
    },
    cutOff(got, sum),
    got.holes > 0 && {
      what: 'missing_trades',
      count: got.holes,
      words: `${many(got.holes, 'time')} their position changed without a trade that the exchange tells of.`,
    },
    coarse > 0 && {
      what: 'coarse_prices',
      count: coarse,
      words: `For ${coarse.toLocaleString('en-US')} of ${many(priced, 'trade')} of theirs only the prices of each quarter of an hour or hour are left.`,
    },
    isUnsure('no_price') && {
      what: 'no_price',
      count: follower.pricedBy.get(0) || follower.hoursUnpriced || null,
      words:
        (follower.pricedBy.get(0) ?? 0) > 0
          ? `For ${many(follower.pricedBy.get(0) ?? 0, 'trade')} of theirs no price of that time is left, and their own price stands.`
          : 'For some hours of holding no price is left, and the last one before it stands.',
    },
    gapsUnknown > 0 && {
      what: 'gap_unknown',
      count: gapsUnknown,
      words: `${many(gapsUnknown, 'market')} had no live prices, so the widest gap of the others counts there.`,
    },
    isUnsure('funding') && {
      what: 'funding',
      count: follower.fundingUnknown,
      words: `What holding cost isn’t known for ${follower.fundingUnknown.toLocaleString('en-US')} of ${many(follower.hoursHeld, 'hour')}. The two ends count the most the exchange lets anybody pay or get for that.`,
    },
    isUnsure('own_margin') && {
      what: 'own_margin',
      count: null,
      words:
        'How long a position lasts on markets where each has money of its own. The two ends count both: all your money behind it, and the least the exchange takes.',
    },
    isUnsure('their_money') && {
      what: 'their_money',
      count: got.guessed?.positions ?? null,
      words: `How much money stood behind their futures when they opened ${many(got.guessed?.positions ?? 1, 'position')}: some of it came or left without a word, or much of it was in coins or somewhere else.${got.guessed ? ` By the other possible amount you would have been left with ${dollars(got.guessed.otherLeft)}.` : ''}`,
    },
    {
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

/** What the sum calls otherwise than the answer. */
const SAID = { other_accounts: 'sub_accounts', left_out: 'markets_left_out' } as const satisfies Partial<Record<Unsure, string>>;
/** Toward less for a gain, and toward worse for a price. Both only in the eighteenth digit. */
const partOf = (bps: Amount): string => formatAmount(bps / 10_000n);
const told = (value: Amount | null): string | null => (value === null ? null : formatAmount(value));

/** The answer as it leaves the service. The sum decides, and here nothing is worked out but the first step and the words. */
export function answerOf(got: Answer, rests: Rests): FollowAnswer {
  const { sum, terms } = rests;
  if (got.cannot !== null) return { ...cannotAnswer(got.cannot, terms, got), unknown: notesWithoutEnds(unknown(got, rests)) };
  const { follower, between, theyMade } = got;
  const { onYourMoney, trader } = theirs(theyMade, sum);
  const instead = bitcoinAt(got, rests);
  const sharpest = sharpestOf(rests.tape.bars, got);
  const steps: FollowAnswer['steps'] = [
    ...(onYourMoney === null ? [] : [{ step: 'not_followed' as const, amount: formatAmount(got.theirTrades - sum.money - onYourMoney) }]),
    ...got.steps.map(({ step, amount }) => ({ step: NAMES[step], amount: formatAmount(amount) })),
  ];
  return {
    from: new Date(got.fromMs).toISOString(),
    until: new Date(got.untilMs).toISOString(),
    verdict: got.verdict,
    cannot: null,
    unsure: got.unsure.map((why) => (why === 'other_accounts' || why === 'left_out' ? SAID[why] : why)),
    says: says(got, rests, steps),
    money: terms.money,
    left: formatAmount(follower.left),
    between: { least: formatAmount(between.least), most: formatAmount(between.most) },
    atTheirs: {
      least: formatAmount(got.atTheirs.least),
      most: formatAmount(got.atTheirs.most),
      bears: got.atTheirs.bearsBps === null ? null : { worse: partOf(got.atTheirs.bearsBps), more: got.atTheirs.bearsBps >= BEARS_MOST },
    },
    later: got.later && {
      orders: got.later.orders,
      from: new Date(got.later.fromMs).toISOString(),
      seconds: got.later.seconds,
      worse: partOf(got.later.worseBps),
    },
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
      ...(sum.stop ? { stopped: follower.stopped } : {}),
    },
    guessed: got.guessed === null ? null : { positions: got.guessed.positions, otherLeft: formatAmount(got.guessed.otherLeft) },
    worstFall: formatAmount(follower.worstFall),
    worstFallAtMost: formatAmount(follower.worstFallInside),
    sharpest: sharpest && { market: sharpest.coin, at: new Date(sharpest.atMs).toISOString(), part: formatAmount(sharpest.part) },
    stoppedAt: follower.stoppedAtMs === null ? null : new Date(follower.stoppedAtMs).toISOString(),
    forcedAt: follower.forcedAtMs === null ? null : new Date(follower.forcedAtMs).toISOString(),
    delays: got.delays.map(({ delayMs, left, least, isGain }) => ({
      seconds: delayMs / 1_000,
      left: formatAmount(left),
      least: formatAmount(least),
      gain: isGain && got.verdict === 'more',
    })),
    starts: got.starts.map(({ fromMs, left, least, isGain }) => ({
      from: new Date(fromMs).toISOString(),
      left: formatAmount(left),
      least: formatAmount(least),
      gain: isGain && got.verdict === 'more',
    })),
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
