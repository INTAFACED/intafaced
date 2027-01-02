import type { FollowAnswer, SoFar, Terms } from '@intafaced/follow-contract';
import { stepsInCents } from '@intafaced/follow-contract/cents';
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
  never_used: 'No trades on this address.',
  trading_key: 'This is an API wallet that trades for another account. Paste the address of that account.',
  vault: 'This is a vault with pooled money, so your copy can’t be sized from it. Paste a trader’s own address.',
  no_trades: 'No trades in this period.',
  no_worth: 'The exchange doesn’t show their account size, so your copy can’t be sized.',
  too_little_known:
    'They trade too often to copy. Your orders would always be late, and the exchange keeps less than two weeks of their trades.',
  missing_trades: 'Too many of their trades are missing from the exchange’s history.',
  market_gone: 'Too much of their volume was on markets that are now delisted, so the result for a copy can’t be calculated.',
  no_prices: 'Price history is missing for too much of this period.',
  no_funding: 'Funding is unknown for too much of this period.',
  not_here: 'They trade markets that aren’t available here, so nothing could have been copied.',
  too_few_followed: 'None of their trades could be copied with this amount and these limits.',
  too_many_markets: `They trade more than ${MARKETS_MOST} markets, too many to read. A partial result would be wrong.`,
  source_wrong: 'The exchange’s data on this trader is inconsistent.',
};
/** That is no missing answer: it is one. */
const NOT_TO_BE_FOLLOWED: ReadonlySet<NonNullable<FollowAnswer['cannot']>> = new Set(['too_little_known', 'not_here']);
const TAKES: Readonly<Record<FollowAnswer['steps'][number]['step'], string>> = {
  not_followed: 'their profit on money and markets you can’t copy',
  start: 'positions they opened before you started',
  small: 'trades too small for your amount',
  limits: 'your own limits',
  later: 'the price move before your order',
  gap: 'the bid-ask spread',
  exchange_fee: 'the exchange’s fee',
  app_fee: 'our fee',
};
/** The same where it was a loss of the trader's that the follower didn't share. */
const SPARES: Readonly<Partial<typeof TAKES>> = {
  not_followed: 'their losses on money and markets you can’t copy',
  start: 'their losses on positions opened before you started',
  small: 'losses on trades too small for your amount',
  limits: TAKES.limits,
};
/** Whoever trades as large as the trader has set no limits of their own, so what held them back isn't called that. */
function limitsOf(
  { limited, stopped, stoppedAtMs }: Answer['follower'],
  { mostPerMarket, stop }: Pick<Rests['sum'], 'mostPerMarket' | 'stop'>,
): string {
  if (mostPerMarket < LEVERAGE_MOST * SCALE) return TAKES.limits;
  const own = [...(stopped > 0 ? ['your stops'] : []), ...(stoppedAtMs === null ? [] : ['your loss limit'])];
  const all = limited > 0 || own.length === 0 ? [stop ? 'trading without leverage' : 'the most the exchange lets you hold', ...own] : own;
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
      NOT_TO_BE_FOLLOWED.has(cannot) ? 'This trader can’t be copied.' : 'The result of copying this trader can’t be calculated.',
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
  forced: 'all positions may have been liquidated during the period',
  stop: 'it’s unknown whether one of your stop losses was hit',
  funding: 'some funding is unknown',
  market_gone: 'some of their volume was on markets that are now delisted',
  left_out: 'some of their volume was on markets that can’t be copied here',
  own_margin: 'some of their markets use isolated margin, where one position can be liquidated on its own',
  missing_trades: 'some of their trades are missing',
  no_price: 'price history is missing for some orders',
  prices_end: 'the latest prices are missing',
  their_money: 'their account size was unknown for some trades',
  other_accounts: 'they also trade with other accounts',
  few_trades: 'with so few closed trades it may be luck',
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
    return `At the trader’s fills, ${mine} ${ends}. ${
      bearsBps >= BEARS_MOST
        ? `Some profit remains even with ${much} worse fills on average across entry and exit.`
        : `The profit disappears with ${much} worse fills on average across entry and exit.`
    }`;
  }
  return most < money
    ? `A loss even at the trader’s fills: ${mine} ${ends}. Faster orders wouldn’t have helped.`
    : `Unclear even at the trader’s fills: ${mine} ${ends}.`;
}
/** Null: nothing was measured, or it moved by less than anybody could read. */
export function laterWords({ later, atTheirs }: Pick<Answer, 'later' | 'atTheirs'>): string | null {
  if (later === null) return null;
  const { orders, fromMs, seconds: after, worseBps } = later;
  const moved =
    abs(worseBps) < SCALE
      ? 'the same to 0.01%'
      : `${worseBps > ZERO ? percentUp(worseBps) : fine(worseBps)} ${worseBps > ZERO ? 'worse' : 'better'} for you`;
  const { bearsBps } = atTheirs;
  const beside =
    bearsBps === null || worseBps < SCALE
      ? ''
      : worseBps < bearsBps
        ? ' That is less than the profit can absorb.'
        : ' That is more than the profit can absorb.';
  return `In their last ${many(orders, 'trade')}, since ${day(fromMs)}, the price ${after < 90 ? seconds(after) : `about ${many(Math.round(after / 60), 'minute')}`} later was ${moved} on average.${beside}`;
}
/** What stands against somebody is never cut to less. */
const percentUp = (bps: Amount): string => fine(((bps + SCALE - 1n) / SCALE) * SCALE);
/** What copying them one to one would have left. */
const beganOf = ({ theyMade, theirTrades }: Pick<Answer, 'theyMade' | 'theirTrades'>, { money }: Pick<SumTerms, 'money'>): Amount =>
  theyMade === null ? theirTrades : money + mul(money, theyMade, 'floor');
/** What makes the two results differ the most, down and up, in the cents of the bars beside it. A cent of a hundred dollars explains nothing. */
function largestOf({ steps, money, began, left }: Pick<FollowAnswer, 'steps' | 'money' | 'began' | 'left'>) {
  const cents = stepsInCents({ steps, money, began, left });
  const by = steps
    .map(({ step, amount }, i) => ({ step, amount: parseAmount(amount), cents: parseAmount(cents[i]?.amount ?? amount) }))
    .sort((a, b) => (a.amount < b.amount ? -1 : 1));
  // A cost spares nobody anything: where it seems to, it only moved the day on which the loss limit ended it.
  const [took, spared] = [by[0], by.filter(({ step }) => SPARES[step] !== undefined).at(-1)];
  const least = parseAmount(money);
  return {
    took: took && -took.amount * 100n > least ? { step: took.step, words: dollarsLost(-took.cents) } : null,
    spared: spared && spared.amount * 100n > least ? { step: spared.step, words: dollars(spared.cents) } : null,
  };
}
const [TOOK, SPARED, LOST] = ['Largest cost to you:', 'Largest loss avoided:', 'The trader lost'];
/** How the same three began until 1 January 2027. Kept answers still have them, so a sentence that is worded anew leaves its old beginning here. */
const [TOOK_ONCE, SPARED_ONCE, LOST_ONCE] = ['What took the most on the way to you:', 'What spared you the most:', 'They themselves lost'];
/** An answer from before its sentences were told in the cents of the screen keeps its words, and gets those amounts. */
export function saysInCents(answer: FollowAnswer): string[] {
  const { took, spared } = largestOf(answer);
  const { made, onYourMoney } = answer.trader;
  const lost =
    made === null || onYourMoney === null
      ? null
      : { part: percentLost(-parseAmount(made)), dollars: dollarsLost(-parseAmount(onYourMoney)) };
  return answer.says.map((line) => {
    const begins = (...all: readonly string[]): boolean => all.some((one) => line.startsWith(one));
    if (lost && begins(LOST, LOST_ONCE)) return line.replace(/[\d.]+%/, () => lost.part).replace(/\$[\d,]+(?:\.\d\d)?/, () => lost.dollars);
    const now = begins(TOOK, TOOK_ONCE) ? took : begins(SPARED, SPARED_ONCE) ? spared : null;
    return now ? line.replace(/\$[\d,]+(?:\.\d\d)?\.$/, () => `${now.words}.`) : line;
  });
}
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
  const few = `Based on only ${many(follower.closed, 'closed trade')}. It may be luck.`;
  if (isLuck) out.push(`Too few trades to tell: ${many(follower.closed, 'closed trade')} may be luck.`);
  const start = `Copying them ${sum.delayMs ? `${seconds(sum.delayMs / 1_000)} later` : 'at once'} with ${dollars(money)} for ${many(days, 'day')} would have left you`;
  // Where money is left at worst, only a single position can have been closed, and the markets where that can happen are no second reason.
  const isOneForced = follower.forcedAtMs === null && unsure.includes('forced') && between.least > ZERO;
  const why = unsure
    .filter((one) => (one !== 'few_trades' || !isLuck) && !(isOneForced && one === 'own_margin'))
    .map((one) => (isOneForced && one === 'forced' ? 'a position may have been liquidated during the period' : WHY[one]));
  // All of them stand in `unknown`. A sentence with six reasons in it is read by nobody.
  const because = `${why.slice(0, 2).join(', and because ')}${why.length > 2 ? `, and for ${many(why.length - 2, 'more reason')}` : ''}`;
  const ends = `${start} between ${dollars(between.least)} and ${dollars(between.most)} after costs`;
  if (isOpen) out.push(atTheirsWords(got, money));
  if (got.verdict === 'unclear')
    out.push(
      unsure.length === 0
        ? `${ends}. Whether that is a profit depends on the delay alone.`
        : why.length === 0
          ? `${ends}, as far as known.`
          : `${ends}, as far as known. Uncertain, because ${because}.`,
    );
  else
    out.push(
      `${start} ${dollars(follower.left)} after costs. Range with the worst and best possible fills${isGuess ? ', and with their uncertain account size' : ''}: ${dollars(between.least)} to ${dollars(between.most)}.`,
    );
  if (!isOpen) out.push(atTheirsWords(got, money));
  const cost = laterWords(got);
  if (cost !== null) out.push(cost);
  if (got.few && !isLuck) out.push(few);
  if (theyMade !== null)
    out.push(
      theyMade >= ZERO
        ? `The trader made ${percent(theyMade)}, or ${dollars(mul(money, theyMade, 'floor'))} on your money.`
        : `${LOST} ${percentLost(-theyMade)}, or ${dollarsLost(-mul(money, theyMade, 'floor'))} on your money.`,
    );
  const instead = inBitcoin(got, rests);
  if (instead !== null) out.push(`Buying and holding Bitcoin would have left you ${dollars(instead)}.`);
  const { took, spared } = largestOf({
    steps,
    money: formatAmount(money),
    began: formatAmount(beganOf(got, sum)),
    left: formatAmount(follower.left),
  });
  // Then the amounts between the two results only say how the way was cut, and this is what matters.
  const named = (step: FollowAnswer['steps'][number]['step'], names: Readonly<Partial<typeof TAKES>>): string | undefined =>
    step === 'limits' ? limitsOf(follower, sum) : names[step];
  if (got.theirTrades <= ZERO) out.push('Copied one to one without your limits, their trades would have lost all your money.');
  else {
    if (took) out.push(`${TOOK} ${named(took.step, TAKES)}, ${took.words}.`);
    if (spared) out.push(`${SPARED} ${named(spared.step, SPARES)}, ${spared.words}.`);
  }
  if (follower.stopped > 0)
    out.push(
      `Your stop losses would${unsure.includes('stop') ? ' most likely' : ''} have closed ${many(follower.stopped, 'position')} before they did.`,
    );
  if (follower.forcedAtMs !== null)
    out.push(
      `On ${day(follower.forcedAtMs)} all your positions would${between.most > ZERO ? ' most likely' : ''} have been liquidated for lack of margin.`,
    );
  if (follower.stoppedAtMs !== null) {
    // Where the better end lies above what the limit leaves, it didn't come to that there.
    const isSure = between.most <= money - mul(money, sum.mostLoss, 'floor');
    out.push(`Your loss limit would${isSure ? '' : ' most likely'} have stopped the copy on ${day(follower.stoppedAtMs)}.`);
  }
  if (starts.length > 0) {
    const won = starts.filter(({ isGain }) => isGain).length;
    // One that ends above by all that is known, and isn't sure, is neither a won day nor a lost one.
    const known = starts.filter(({ least }) => least > money).length;
    out.push(
      known > won
        ? `Of ${starts.length} other start dates, ${known} would have made a profit as far as known, ${won === 0 ? 'none' : `only ${won}`} of them for certain.`
        : `Of ${starts.length} other start dates, ${won === 0 ? 'none' : won} would have made a profit for certain.`,
    );
  }
  const [fell, atMost] = [percentLost(follower.worstFall), percentLost(follower.worstFallInside)];
  out.push(`Max drawdown ${fell}${fell === atMost ? '' : `, possibly ${atMost} for a moment`}.`);
  return out;
}

const times = (value: string): string => (value === '1' ? 'your full amount' : `${value} times your amount`);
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
      words: `Your orders fill ${seconds(terms.delaySeconds)} after theirs.`,
    },
    {
      what: 'price_after_delay',
      value: 'between two known prices',
      words:
        'Your fill price is estimated between theirs and the next known price: one minute later for recent days, up to an hour for older trades. The range uses the worst and the best price of that minute or hour for every order.',
    },
    {
      what: 'gap',
      value: range(gaps),
      words: 'Market orders, so each one costs half the bid-ask spread. The spread is from our last reading, at most six hours old.',
    },
    {
      what: 'exchange_fee',
      value: range(fees),
      words: 'The exchange’s taker fee at the lowest volume tier.',
    },
    { what: 'app_fee', value: range([sum.appFeeBps]), words: 'INTAFACED’s fee is added.' },
    {
      what: 'smallest_order',
      value: SMALLEST_ORDER,
      words: `Minimum order $${SMALLEST_ORDER}, except to close a whole position. A long with a stop loss needs slightly more, so that the stop loss still meets the minimum at a lower price. Smaller amounts wait until they reach it.`,
    },
    {
      what: 'share',
      value: terms.share,
      words: 'Each new position takes the same share of your money as of their futures account at that time.',
    },
    {
      what: 'limits',
      value: `${terms.mostPerMarket} / ${terms.mostLeverage} / ${terms.mostLoss}`,
      words: `${sum.stop ? 'No leverage: open positions never exceed your own money. ' : ''}At most ${times(terms.mostPerMarket)} in one market and ${times(terms.mostLeverage)} in total${terms.mostLoss === '1' ? '' : `. The copy stops at a ${percent(sum.mostLoss)} loss`}.`,
    },
    ...(sum.stop
      ? [
          {
            what: 'stop' as const,
            value: String(terms.stop),
            words: `Every opening order has a stop loss ${percent(sum.stop)} from its price. It fills there, or at the first price beyond it. That market isn’t copied again until they have closed. All stop losses together stay within your loss limit, so some orders are smaller. Markets below 5× max leverage or with isolated margin only are left out. Stop losses trigger on the mark price, which can differ slightly from traded prices.`,
          },
        ]
      : []),
    {
      what: 'at_start',
      value: terms.atStart,
      words:
        terms.atStart === 'leave'
          ? 'Positions they opened before you started aren’t copied until they have closed them.'
          : 'You join their open positions at the price of that hour.',
    },
    {
      what: 'holding_cost',
      value: 'yes',
      words:
        'Funding at their rate of the same hour, scaled to your size. Where theirs is unknown, the exchange’s public rate of that hour.',
    },
    { what: 'closed_at_end', value: 'yes', words: 'Positions still open at the end are closed at the last price, including costs.' },
    {
      what: 'by_force',
      value: 'yes',
      words:
        'Liquidation follows the exchange’s current rules, with cross margin. For markets with isolated margin, the low end of the range assumes only the minimum margin the exchange takes.',
    },
    {
      what: 'loss_looked_at_hourly',
      value: String(HOUR_MS / 1_000),
      words: 'The loss limit is checked once an hour, so a fast move can exceed it.',
    },
  ];
}

/** Nobody can know these about anybody. */
const NEVER_KNOWN: readonly Unknown[] = [
  { what: 'future', count: null, words: 'Past results. They don’t predict future ones.' },
  {
    what: 'other_accounts',
    count: null,
    words: 'Whether they trade with other accounts or on other exchanges. A trade here may hedge one there.',
  },
  { what: 'reasons', count: null, words: 'Why they trade. They haven’t agreed to be copied and don’t know about it.' },
  {
    what: 'depth',
    count: null,
    words: 'Market depth. A large order, or many people copying the same trader at once, gets worse fills than this.',
  },
];
/** Where too little is left the answer itself says so, and the oldest trade that was read isn't always the oldest one that is told. */
const cutOff = ({ fromMs, cannot }: Pick<Answer, 'fromMs' | 'cannot'>, sum: Pick<SumTerms, 'fromMs'>): Unknown | false =>
  cannot !== 'too_little_known' &&
  fromMs > sum.fromMs && {
    what: 'history_cut',
    count: null,
    words: `The exchange’s history starts on ${day(fromMs)}, so the period begins there.`,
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
      words: `Skill or luck. Fewer than ${FEW_CLOSED} closed trades can’t show which.`,
    },
    leftOut.trades > 0 && {
      what: 'markets_left_out',
      count: leftOut.trades,
      words: `${many(leftOut.trades, 'trade')} on ${many(leftOut.coins, 'market')} are left out, because they can’t be copied here${stopFails.size > 0 ? ` (on ${[...stopFails].slice(0, 3).join(', ')}${stopFails.size > 3 ? ` and ${stopFails.size - 3} more` : ''} liquidation would come before your stop loss)` : ''} or because they are too small to change the answer: ${share(leftOut)} of all they traded.`,
    },
    gone.trades > 0 && {
      what: 'market_gone',
      count: gone.trades,
      words: `${many(gone.trades, 'trade')} on ${many(gone.coins, 'market')} that are now delisted: ${share(gone)} of their volume. You would have copied them too, and their result can’t be calculated any more.`,
    },
    isUnsure('forced') && {
      what: 'forced',
      count: null,
      words:
        follower.forcedAtMs === null && got.between.least > ZERO
          ? 'Whether a position was liquidated. At the worst prices of an hour its isolated margin was too low, and the low end of the range counts that.'
          : follower.forcedAtMs === null
            ? 'Whether all positions were liquidated. With the worst prices of an hour all at once the margin was too low, so the low end of the range is zero.'
            : 'How much is left after a full liquidation. At worst nothing.',
    },
    isUnsure('stop') && {
      what: 'stop',
      count: follower.stoppedPerhaps || null,
      words:
        'Whether the price hit one of your stop losses while it was active. Only the high and low of that hour are available, so the range covers both cases.',
    },
    isUnsure('other_accounts') && {
      what: 'sub_accounts',
      count: reading.others || null,
      words:
        reading.role === 'sub-account'
          ? 'What they do in their other accounts. This is one of several sub-accounts, and a trade here may hedge one there.'
          : `What they do in their other accounts. They have ${many(reading.others, 'sub-account')}, and a trade here may hedge one there.`,
    },
    follower.closedUnpriced > 0 && {
      what: 'prices_end',
      count: follower.closedUnpriced,
      words: `The latest prices are missing for ${many(follower.closedUnpriced, 'position')}, so ${follower.closedUnpriced === 1 ? 'it was' : 'they were'} closed at an older price.`,
    },
    cutOff(got, sum),
    got.holes > 0 && {
      what: 'missing_trades',
      count: got.holes,
      words: `${many(got.holes, 'time')} their position changed without a trade in the exchange’s history.`,
    },
    coarse > 0 && {
      what: 'coarse_prices',
      count: coarse,
      words: `Only 15-minute or hourly prices are available for ${coarse.toLocaleString('en-US')} of their ${many(priced, 'trade')}.`,
    },
    isUnsure('no_price') && {
      what: 'no_price',
      count: follower.pricedBy.get(0) || follower.hoursUnpriced || null,
      words:
        (follower.pricedBy.get(0) ?? 0) > 0
          ? `Price history is missing for ${many(follower.pricedBy.get(0) ?? 0, 'trade')} of theirs, so their own fill price is used.`
          : 'Price history is missing for some hours, so the last known price is used.',
    },
    gapsUnknown > 0 && {
      what: 'gap_unknown',
      count: gapsUnknown,
      words: `${many(gapsUnknown, 'market')} had no live prices, so the widest spread of the others is used there.`,
    },
    isUnsure('funding') && {
      what: 'funding',
      count: follower.fundingUnknown,
      words: `Funding is unknown for ${follower.fundingUnknown.toLocaleString('en-US')} of ${many(follower.hoursHeld, 'hour')}. The range assumes the exchange’s maximum rate, paid or received.`,
    },
    isUnsure('own_margin') && {
      what: 'own_margin',
      count: null,
      words:
        'When a position with isolated margin is liquidated. The range covers both cases: all your money as margin, and the minimum the exchange takes.',
    },
    isUnsure('their_money') && {
      what: 'their_money',
      count: got.guessed?.positions ?? null,
      words: `Their account size when they opened ${many(got.guessed?.positions ?? 1, 'position')}: money moved without a record, or much of it was in coins or elsewhere.${got.guessed ? ` With the other possible size you would have been left with ${dollars(got.guessed.otherLeft)}.` : ''}`,
    },
    {
      what: 'falls_between',
      count: null,
      words: `Your drawdown between two checks. We check hourly, after every order and after every payment. With all prices in between at their worst at once, it was ${percentLost(follower.worstFallInside)}.`,
    },
    got.theyMade === null && {
      what: 'their_result',
      count: null,
      words: 'The trader’s own result. The exchange’s history doesn’t show it for this period.',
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
    began: formatAmount(beganOf(got, sum)),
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
