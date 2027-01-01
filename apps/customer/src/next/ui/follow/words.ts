/** What the room says. The lower end stands beside the upper one at the same size, and bad news is said in the same words as good news. */
import { centsTo, noBetter, noLess, percentOf, usd } from '../../base/cents.ts';
import { abs, add, cmp, isDec, isZero, max, min, mul, neg, round, sign, sub, div } from '../../base/dec.ts';
import { money } from '../../base/format.ts';
import { dayIn, monthShort, numberFormatter, yearOf } from '../../base/shared.ts';
import type { Dec, Time } from '../../plug.ts';
import type {
  FollowAnswer,
  FollowCannot,
  FollowDrawn,
  FollowDrawnRow,
  FollowRange,
  FollowRow,
  FollowSoFar,
  FollowState,
  FollowStep,
  FollowTerms,
  FollowTrader,
  FollowUnsure,
} from '../../plug/follow.ts';

/** Whole cents, always cut toward less for whoever follows: nothing is shown better than it was. */
export const dollars = (of: Dec, plus = false): string => {
  return usd(noBetter(of), { plus, bare: true });
};
/** What a thing took (below zero) or spared, without its sign. Cut with the sign still on, so it is the same to the cent as the signed figure beside it. */
const size = (of: Dec): string => dollars(abs(noBetter(of)));
/** A cost or a loss that is told as a plain amount: never shown smaller than it was. */
export const costs = (of: Dec): string => dollars(noLess(of));
/** A part as percent with one decimal, cut toward less: "0.3142" is "31.4%". What is below zero, or a loss without its sign (`up`), is never shown smaller than it was. */
export const percent = (of: Dec, how: { plus?: boolean; up?: boolean } = {}): string => {
  const way = (how.up ?? sign(of) < 0) ? 'ceil' : 'floor',
    cut = round(mul(abs(of), '100', way), 1, way),
    signed = sign(of) < 0 ? neg(cut) : cut;
  return `${money(signed, { places: isZero(sub(cut, round(cut, 0, 'floor'))) ? 0 : 1, plus: how.plus ?? false })}%`;
};
/** The colour goes with the figure that is written: what reads "$0" has none. */
export const toneOf = (of: Dec): '' | 'up' | 'down' => {
  const s = sign(noBetter(of));
  return s > 0 ? 'up' : s < 0 ? 'down' : '';
};
const isOne = (r: FollowRange): boolean => dollars(r.least) === dollars(r.most);
/** Both ends, always: "$1,014.03 to $1,067.26". */
export const rangeWords = (r: FollowRange): string => (isOne(r) ? dollars(r.least) : `${dollars(r.least)} to ${dollars(r.most)}`);
/** What was made or lost, both ends: "+$14.03 to +$67.26". */
export const gainOf = ({ least, most }: FollowRange, of: Dec): FollowRange => ({ least: sub(least, of), most: sub(most, of) });
export const gainWords = (r: FollowRange): string =>
  isOne(r) ? dollars(r.least, true) : `${dollars(r.least, true)} to ${dollars(r.most, true)}`;
export const partWords = ({ least, most }: FollowRange, of: Dec): string => {
  const [a, b] = [least, most].map((end) => {
    // Toward less at both ends, as the dollars beside it: a loss is never shown smaller than it was.
    return percent(div(sub(end, of), of, 'floor'), { plus: true });
  });
  return a === b ? a! : `${a} to ${b}`;
};

/** The service counts whole days as they are in UTC, so they have one name for everybody. */
export const shortDay = (at: Time): string => `${Number(dayIn(at, 'UTC').slice(8))} ${monthShort(at, 'UTC')}`;
export const day = (at: Time): string => `${shortDay(at)} ${yearOf(at, 'UTC')}`;
export const count = (n: number): string => numberFormatter({ maximumFractionDigits: 0 }, 'en-US').format(n);
export const many = (n: number, one: string): string => `${count(n)} ${one}${n === 1 ? '' : 's'}`;
export const late = (seconds: number): string =>
  seconds >= 60 && seconds % 60 === 0 ? many(seconds / 60, 'minute') : many(seconds, 'second');
export const lateWords = (seconds: number): string => (seconds === 0 ? 'At once' : `${late(seconds)} later`);
/** "0x1234…abcd": both ends, because the ends are what people compare. */
export const shortOf = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const daysOf = ({ from, until }: Pick<FollowAnswer, 'from' | 'until'>): number => Math.round((until - from) / 86_400_000);

// ---------------------------------------------------------------- the answer

/** A gain on a handful of trades is no news. That there are so few is, and it comes first. */
export const isLuck = ({
  few,
  money,
  between,
  atTheirs,
}: Pick<FollowAnswer, 'few' | 'money' | 'between'> & Partial<Pick<FollowAnswer, 'atTheirs'>>): boolean =>
  few && between !== null && cmp((isOpen({ money, between }) && atTheirs ? atTheirs : between).least, money) > 0;
/** It ends below their money and above it: the prices of a few seconds decide it, and the trader's own prices are known better. */
const isOpen = ({ money, between }: Pick<FollowAnswer, 'money' | 'between'>): boolean =>
  between !== null && cmp(between.least, money) <= 0 && cmp(between.most, money) >= 0;
/** A part as percent, to the hundredth. `up`: against whoever hopes. */
const fine = (part: Dec, up = false): string => {
  const cut = percentOf(abs(part), up ? 'ceil' : 'floor');
  return isZero(cut) ? 'less than 0.01%' : `${cut}%`;
};
/**
 * What their own prices would have left, and in the same breath how little of it a later one leaves. Nobody gets those prices, so the first half never
 * stands without the second, and both have one size. Null: an older answer.
 */
export function atTheirsOf({ atTheirs: a, money }: Pick<FollowAnswer, 'atTheirs' | 'money'>): {
  readonly begins: string;
  readonly lit: string;
  readonly ends: string;
} | null {
  if (!a) return null;
  const mine = `your ${dollars(money)} would have become`,
    lit = rangeWords(a);
  if (a.bears)
    return {
      begins: `At the trader’s fills, ${mine}`,
      lit,
      ends: a.bears.more
        ? `Some profit remains with ${fine(a.bears.worse)} worse fills on average across entry and exit.`
        : `The profit disappears with ${fine(a.bears.worse)} worse fills on average across entry and exit.`,
    };
  return cmp(a.most, money) < 0
    ? { begins: `Even at the trader’s fills, ${mine}`, lit, ends: 'That’s a loss even without a delay.' }
    : { begins: `At the trader’s fills, ${mine}`, lit, ends: 'The estimate includes both a gain and a loss.' };
}
/** The same in one line, for wherever it isn't the head. */
export const atTheirsWords = (a: FollowAnswer): string => {
  const said = atTheirsOf(a);
  return said ? `${said.begins} ${said.lit}. ${said.ends}` : '';
};
export const DRAWN = 'Randomly selected traders';
/** Nobody has read them yet, or nobody can say now whether somebody has. */
const UNREAD = { says: 'Read them now', more: 'in a few minutes', tone: '' } as const;
/** One line about a trader that was drawn, always with both halves. */
export function drawnWords(a: Omit<FollowDrawnRow, 'id' | 'address' | 'readAt' | 'later' | 'made'> | undefined): {
  readonly says: string;
  readonly more: string;
  readonly tone: '' | 'down';
} {
  if (!a) return UNREAD;
  const { atTheirs: t, money, between } = a;
  if (a.cannot || (!t && !between)) return { says: 'Nobody can say', more: '', tone: '' };
  if (isLuck(a)) return { says: 'Too few trades', more: 'a gain on so few may be luck', tone: '' };
  if (!t) return { says: rangeWords(between!), more: 'by the worst and the best price', tone: a.verdict === 'less' ? 'down' : '' };
  if (t.bears)
    return {
      says: rangeWords(t),
      more: t.bears.more ? `some is left even at ${fine(t.bears.worse)} worse` : `the gain is gone at ${fine(t.bears.worse)} worse`,
      tone: '',
    };
  return cmp(t.most, money) < 0
    ? { says: rangeWords(t), more: 'a loss even at their prices', tone: 'down' }
    : { says: rangeWords(t), more: 'not sure even at their prices', tone: '' };
}
/** So much worse each price may easily come out. A gain that doesn't bear it is counted beside the gains, in the same sentence. */
const EASILY = '0.001';
const FEW_READ = 10;
/** What became of all of them, the losses first and no gain without how little it bears. */
export function allDrawnWords({ from, of, rows }: Omit<FollowDrawn, 'lot'>): readonly string[] {
  const kinds = rows.map((one) =>
      one.cannot || !one.atTheirs || isLuck(one)
        ? 'nobody'
        : one.atTheirs.bears
          ? 'more'
          : cmp(one.atTheirs.most, one.money) < 0
            ? 'less'
            : 'open',
    ),
    count = (kind: (typeof kinds)[number]): number => kinds.filter((one) => one === kind).length,
    [less, more, unsure] = [count('less'), count('more'), count('open') + count('nobody')],
    gone = rows.filter(
      (one, n) => kinds[n] === 'more' && !one.atTheirs!.bears!.more && cmp(one.atTheirs!.bears!.worse, EASILY) <= 0,
    ).length;
  const known = rows.filter(({ made }) => made !== null),
    lost = known.filter(({ made }) => cmp(made!, '0') < 0).length,
    rule = `${from} traders were drawn by lot. These ${of} can be followed with $1,000: enough trades and not too many, in markets that are here, and large enough to copy. How it went played no part.${rows.length === 0 ? ' Select a trader to see their history.' : rows.length < of ? ` ${rows.length} ${rows.length === 1 ? 'is' : 'are'} read so far.` : ''}`;
  // A share of so few says nothing about them all.
  if (rows.length < Math.min(FEW_READ, of)) return [rule];
  return [
    rule,
    [
      `${less || 'None'} would have lost you money even at ${less === 1 ? 'its' : 'their'} exact prices.`,
      more
        ? `${more} would have made some there, and for ${gone || 'none'} of those it is gone if your prices are 0.1% worse.`
        : 'None would have made any.',
      unsure ? `For ${unsure} nobody can say which.` : '',
      known.length ? `They themselves: ${lost} of the ${known.length} whose own result is known lost money.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  ];
}
/** Which side of it they would be on: measured on this trader's newest trades, and never guessed. */
export function laterWords({ later: l, atTheirs }: Pick<FollowAnswer, 'later' | 'atTheirs'>): string {
  if (!l) return '';
  const way = sign(l.worse),
    after = l.seconds < 90 ? many(l.seconds, 'second') : `about ${many(Math.round(l.seconds / 60), 'minute')}`,
    bears = atTheirs?.bears;
  return `In their last ${many(l.orders, 'trade')}, since ${shortDay(l.from)}, the price ${after} later was ${way ? `${fine(l.worse, way > 0)} ${way > 0 ? 'worse' : 'better'} for you` : 'the same'} on average.${
    bears && way > 0 ? ` That is ${cmp(l.worse, bears.worse) < 0 ? 'less' : 'more'} than the gain can bear.` : ''
  }`;
}
/** Green only where the service says that everything a gain rests on is known. A loss is told as one. */
export const toneFor = (a: Pick<FollowAnswer, 'few' | 'verdict'>): '' | 'up' | 'down' =>
  a.verdict === 'more' && !a.few ? 'up' : a.verdict === 'less' ? 'down' : '';
/** The one question every figure, bar and line of an answer asks before it is green: is all of it a sure gain? */
export const isGreen = (a: Pick<FollowAnswer, 'few' | 'verdict'>): boolean => toneFor(a) === 'up';
/** A figure out of it. `gain`: whether this one is a sure gain by itself. */
export const toneIn = (a: Pick<FollowAnswer, 'few' | 'verdict'>, made: Dec, gain = true): '' | 'up' | 'down' => {
  const tone = toneOf(made);
  return tone === 'up' && !(gain && isGreen(a)) ? '' : tone;
};

/** Whoever trades like a machine, or only where nobody can follow: that is an answer, and not a missing one. */
const isNotToBeFollowed = (cannot: FollowCannot | null): boolean => cannot === 'too_little_known' || cannot === 'not_here';
/** The first line in three pieces, so that both ends in it can be lit: "Your $1,000 would have become", "$1,014.03 to $1,067.26". */
export function headOf(a: FollowAnswer): {
  readonly begins: string;
  readonly lit: string;
  readonly tone: '' | 'up' | 'down';
  readonly ends: string;
  /** The second half of it is as large as the first. */
  readonly isWhole?: true;
} {
  if (isNotToBeFollowed(a.cannot)) return { begins: '', lit: 'You can’t follow them', tone: '', ends: '.' };
  if (a.elsewhere.length > 0) return { begins: '', lit: 'They trade from another account', tone: '', ends: '.' };
  if (a.verdict === 'cannot' || !a.between)
    return { begins: '', lit: 'Nobody can say', tone: '', ends: 'what following them would have left you.' };
  if (isLuck(a)) return { begins: '', lit: 'Too few trades to tell', tone: '', ends: '' };
  const theirs = isOpen(a) ? atTheirsOf(a) : null;
  if (theirs) return { ...theirs, tone: '', isWhole: true };
  return {
    begins: `Your ${dollars(a.money)} would have become`,
    lit: rangeWords(a.between),
    tone: toneFor(a),
    ends: '',
  };
}
const UNSURE: Readonly<Record<FollowUnsure, string>> = {
  forced: 'everything may have been liquidated on the way, and then nothing is left',
  stop: 'nobody knows whether the price reached one of your stops',
  funding: 'what holding cost isn’t known for all of it',
  market_gone: 'a part of it was on markets the exchange has closed since',
  missing_trades: 'some of their trades are missing',
  no_price: 'for some orders no price of that moment is left',
  prices_end: 'the last prices are missing',
  sub_accounts: 'they trade with other accounts beside this one',
  markets_left_out: 'a part of what they traded can’t be followed here',
  own_margin: 'some of their markets use isolated margin, where one position can be liquidated alone',
  their_money: 'nobody knows how much money stood behind their trades',
  few_trades: 'so few finished trades may just as well be luck',
};
const ONE_FORCED = 'a position may have been liquidated on the way';
/** Why nobody can be sure of it. What happened for certain has its own sentence. Where money is left at worst, only a single position can have ended. */
const whyUnsure = ({ unsure, forcedAt, between }: FollowAnswer): string => {
  const isOne = forcedAt === null && unsure.includes('forced') && between !== null && sign(between.least) > 0;
  return listed(
    unsure
      // Few trades are the headline already, or have their own sentence beside this one.
      .filter((one) => one !== 'few_trades' && (one !== 'forced' || forcedAt === null) && !(isOne && one === 'own_margin'))
      .map((one) => (isOne && one === 'forced' ? ONE_FORCED : UNSURE[one])),
  );
};
/** The two that weigh most, and how many more there are: all of them stand under "Sources of uncertainty". */
const listed = (all: readonly string[]): string =>
  `${all.slice(0, 2).join(', and ')}${all.length > 2 ? `. There ${all.length === 3 ? 'is' : 'are'} ${many(all.length - 2, 'more reason')}` : ''}`;
/** Whether it was worth it, in one sentence, with what the same money in Bitcoin did. */
export function verdictWords(a: FollowAnswer): string {
  if (!a.between) return '';
  const why = whyUnsure(a);
  if (isLuck(a))
    return `${a.orders ? many(a.orders.closed, 'finished trade') : 'So few trades'} may just as well be luck. By ${a.orders?.closed === 1 ? 'it' : 'them'} your ${dollars(a.money)} would have become ${rangeWords(a.between)} (${partWords(a.between, a.money)})${why ? `, and not even that is sure: ${why}` : ''}.`;
  if (why) {
    if (a.verdict === 'less') return `A loss after every cost. Not all of it is sure: ${why}.`;
    const known =
      cmp(a.between.least, a.money) > 0
        ? 'A gain by what is known, and nobody can say for sure'
        : 'Perhaps a gain, perhaps a loss: nobody can say which';
    return `${known}, because ${why}.`;
  }
  const better = a.inBitcoin === null ? 0 : cmp(a.between.least, a.inBitcoin) > 0 ? 1 : cmp(a.between.most, a.inBitcoin) < 0 ? -1 : 0,
    bitcoin =
      a.inBitcoin === null
        ? ''
        : better > 0
          ? a.verdict === 'less'
            ? ', though less than Bitcoin would have lost you'
            : ', and more than Bitcoin'
          : better < 0
            ? a.verdict === 'less'
              ? ', and Bitcoin would have left you more'
              : ', but Bitcoin would have left you more'
            : ', about as much as Bitcoin';
  const begins =
    a.verdict === 'more'
      ? 'A gain after every cost'
      : a.verdict === 'less'
        ? 'A loss after every cost'
        : 'Perhaps a gain, perhaps a loss: nobody can say which';
  return `${begins}${bitcoin}.`;
}
/** What ended it before its time. Where the better end lies above what such an end leaves, it isn't sure that it came to that. */
export function endedWords({ forcedAt, stoppedAt, mostLoss, money, between }: FollowAnswer): string {
  const likely = (leaves: Dec): string => (between !== null && cmp(between.most, leaves) > 0 ? ' most likely' : '');
  if (forcedAt !== null) return `Everything would${likely('0')} have been liquidated on ${shortDay(forcedAt)}: not enough margin left.`;
  return stoppedAt === null
    ? ''
    : `Your loss limit of ${percent(mostLoss)}${likely(sub(money, mul(money, mostLoss, 'floor')))} ended it on ${shortDay(stoppedAt)}.`;
}
/** Why the two ends are apart. */
export const apartWords = (
  { delaySeconds }: Pick<FollowTerms, 'delaySeconds'>,
  { guessed, unsure }: Pick<FollowAnswer, 'guessed' | 'unsure'>,
): string =>
  `${
    delaySeconds === 0
      ? 'At once means at the trader’s own price, and nobody gets a better one.'
      : 'The two ends are the best and the worst price that is known around each of your orders: of its minute in the last days, of its quarter of an hour or its whole hour before that.'
  }${guessed ? ` They also count both sizes that ${many(guessed, 'position')} can have had, because two amounts of money can have stood behind ${guessed === 1 ? 'it' : 'them'}.` : ''}${unsure.includes('funding') ? ' And the most that unknown hours can have cost or brought.' : ''}`;
export const theirsWords = ({ made, onYourMoney }: FollowTrader): string =>
  made === null || onYourMoney === null
    ? 'What they made themselves isn’t in the exchange’s record.'
    : sign(onYourMoney) < 0
      ? `They themselves lost ${percent(abs(made), { up: true })}, which is ${size(onYourMoney)} on your money.`
      : `They themselves made ${percent(made)}, which is ${dollars(onYourMoney)} on your money.`;

/** What holds back whoever trades as large as they do: their own limits are off then, so nothing may be called that. In a sentence, and in the chart. */
const HELD = {
  exchange: ['the most the exchange lets you hold', 'the exchange’s limit'],
  // With a stop on every order nothing is borrowed, and that holds them back long before the exchange does.
  money: ['trading without borrowed money', 'no borrowed money'],
  stops: ['your stops', 'your stops'],
  loss: ['your loss limit', 'your loss limit'],
} as const;
type How = Pick<FollowTerms, 'size'> & Partial<Pick<FollowTerms, 'stop'>>;
const mostBy = ({ stop }: How): 'exchange' | 'money' => (stop ? 'money' : 'exchange');
/** Those that did. The sentence and the chart both ask here, so that one amount never has two names. */
function heldBy({ orders, stoppedAt }: Pick<FollowAnswer, 'orders' | 'stoppedAt'>, how: How): readonly (keyof typeof HELD)[] {
  const own = [...(orders?.stopped ? (['stops'] as const) : []), ...(stoppedAt === null ? [] : (['loss'] as const))];
  return orders?.limited || !own.length ? [mostBy(how), ...own] : own;
}
const inRow = (all: readonly string[], and: string): string =>
  all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')}${and}${all.at(-1)}`;
function limitWords(a: FollowAnswer, how: How): string {
  const by = heldBy(a, how);
  if (how.size === 'theirs')
    return inRow(
      by.map((one) => HELD[one][0]),
      ' and ',
    );
  const own = by.filter((one) => one !== mostBy(how)).map((one) => HELD[one][0]);
  return `your own limits (${inRow([`at most ${dollars(a.money)} in each market`, ...own], ', and ')})`;
}
/** Under its column there is room for three short lines. */
function limitName(a: FollowAnswer, how: How): string {
  if (how.size === 'careful') return 'Your own limits';
  const by = heldBy(a, how),
    name =
      by.length > 2
        ? how.stop
          ? 'no borrowed money and your limits'
          : 'the exchange’s limit and yours'
        : by.map((one) => HELD[one][1]).join(' and ');
  return `${name[0]!.toUpperCase()}${name.slice(1)}`;
}
const TOOK: Readonly<Record<FollowStep, string>> = {
  not_followed: 'what they made with money and markets you can’t follow',
  start: 'trades they were in before you came',
  small: 'trades too small for your money',
  limits: 'your own limits',
  later: 'the price moving before your order',
  gap: 'the gap between buyers and sellers',
  exchange_fee: 'the exchange’s fee, higher than theirs',
  app_fee: 'what INTAFACED’s fee changed',
};
/** Where it was a loss of theirs that you didn't share. A cost spares nobody anything, so it isn't here. */
const SPARED: Readonly<Partial<Record<FollowStep, string>>> = {
  not_followed: 'what they lost with money and markets you can’t follow',
  start: 'what they lost on trades they were in before you came',
  small: 'losses on trades too small for your money',
  limits: 'your own limits',
};
export const OVER = 'Copied one to one and without your limits, their trades would have used up all your money.';
/** Then the amounts between the two results only say how the way was cut. */
export const usedUp = (a: FollowAnswer): boolean => {
  const first = a.steps.find((one) => one.step === 'not_followed');
  return a.began !== null && sign(add(a.began, first?.amount ?? '0')) <= 0;
};
/**
 * What each step took or spared, in the cents it is written in, so that from their result, as it is written, they lead exactly to yours. The sentence and the
 * bars both take it from here. Less than a cent is "0".
 */
function stepsInCents(a: FollowAnswer): FollowAnswer['steps'] {
  if (a.left === null || a.began === null) return a.steps;
  const amounts = a.steps.map((one) => one.amount),
    made = (of: Dec): Dec => noBetter(sub(of, a.money)),
    whole = sub(made(a.left), made(a.began)),
    cents = centsTo(amounts, whole),
    // Steps that aren't all of the way have no sum: each is cut by itself.
    isAll = cmp(add('0', ...cents), whole) === 0;
  return a.steps.map((one, i) => ({ ...one, amount: isAll ? cents[i]! : noBetter(one.amount) }));
}
export interface Reason {
  readonly step: FollowStep;
  readonly words: string;
  readonly amount: string;
}
/**
 * Why their result and yours are apart, with the amounts, the largest first: at most two. It stands beside the two numbers, because without it nobody
 * believes them. Only what pulls in the direction of the whole difference explains it.
 */
export function reasonsOf(a: FollowAnswer, how: How): { readonly begins: string; readonly all: readonly Reason[] } | null {
  if (a.left === null || a.began === null || usedUp(a)) return null;
  const down = cmp(a.left, a.began) < 0,
    least = mul(a.money, '0.005', 'floor'),
    pulls = stepsInCents(a)
      .filter(
        ({ step, amount }) => (down ? sign(amount) < 0 : sign(amount) > 0 && SPARED[step] !== undefined) && cmp(abs(amount), least) > 0,
      )
      .sort((x, y) => cmp(abs(y.amount), abs(x.amount)))
      .slice(0, 2)
      .map(({ step, amount }) => ({
        step,
        words: step === 'limits' ? limitWords(a, how) : down ? TOOK[step] : SPARED[step]!,
        amount: size(amount),
      }));
  if (!pulls.length) return null;
  return { begins: down ? 'What you would have missed or paid' : 'What you would have been spared', all: pulls };
}

/** The address is quiet, and the exchange shows others beside it. What they are called there is the trader's own word, and isn't told. */
export const elsewhereWords = ({ elsewhere }: Pick<FollowAnswer, 'elsewhere'>): readonly [why: string, next: string] => [
  'From this address they made no trade in this time.',
  elsewhere.length > 1
    ? 'The exchange says these belong to the same person, and they trade from there:'
    : 'The exchange says this one belongs to the same person, and they trade from there:',
];
const CANNOT: Readonly<Record<FollowCannot, readonly [why: string, next: string]>> = {
  never_used: [
    'Nobody has ever traded with this address on Hyperliquid.',
    'Check that it is the address they trade with, not the one they hold coins in.',
  ],
  trading_key: ['This address is only a key that trades for another account.', 'Paste the address of that account, and it can be read.'],
  vault: [
    'This is a vault: the money in it belongs to many people, so it doesn’t say how large your trades would have been.',
    'Paste the address of a person who trades.',
  ],
  no_trades: ['They made no trade in this time.', 'Choose more days, and older trades count too.'],
  no_worth: [
    'The exchange doesn’t say how much money they had, so nobody knows how large your trades would have been.',
    'You would be following somebody whose risk nobody can see.',
  ],
  too_little_known: [
    'They trade so often, like a machine, that your orders would always come too late.',
    'What came of it nobody can say either: the exchange keeps only their newest trades, less than two weeks of them.',
  ],
  missing_trades: [
    'Too many of their trades are missing from what the exchange still tells.',
    'Whatever is said about their result, nobody can check it.',
  ],
  market_gone: [
    'Too much of what they traded was on markets the exchange has closed since.',
    'Nobody can work out any more how that would have ended for you. Fewer days may leave it out.',
  ],
  no_funding: ['What holding their positions cost isn’t known for too much of that time.', 'Fewer days may be known in full.'],
  no_prices: ['For too many of their trades the prices of that moment are gone.', 'Fewer days may still have their prices.'],
  not_here: [
    'They trade on markets that can’t be traded here, so no order of yours could have followed them.',
    'Somebody who trades the coins that are listed here can be followed.',
  ],
  too_few_followed: [
    'None of their trades could have been copied: too small for this much money, or part of a position they were in before you came.',
    'More money may change that, or joining the trades they have open.',
  ],
  too_many_markets: [
    'They trade on more markets than can be read. Without all of them the answer would be wrong.',
    'It looks like a machine that trades everything a little.',
  ],
  source_wrong: ['What the exchange told of them doesn’t fit together.', 'Read them again later. A wrong answer would be worse than none.'],
};
export const cannotWords = (of: FollowCannot | null): readonly [string, string] =>
  of ? CANNOT[of] : ['Too little is known about them.', 'Read them again later.'];

// ---------------------------------------------------------------- as visible as the gain

export interface Fact {
  readonly name: string;
  readonly value: string;
  readonly more: string;
  /** It speaks against believing the answer. */
  readonly heed?: boolean;
}
/** On how many of the days somebody would surely have ended above what they began with, and on how many by all that is known. */
export const wonOf = ({ starts, money }: Pick<FollowAnswer, 'starts' | 'money'>): { readonly sure: number; readonly known: number } => ({
  sure: starts.filter((one) => one.gain).length,
  known: starts.filter((one) => one.gain || cmp(one.least, money) > 0).length,
});
/**
 * What stands behind "at worst" where that isn't the worst: something is unknown that no price tells. Without it, a worst end above the money and
 * "not surely" would stand side by side and contradict each other.
 */
export const BY_KNOWN = 'by what is known';
/** That there are few trades makes a gain luck, and its worst price no better known. */
const isWorst = ({ unsure }: Pick<FollowAnswer, 'unsure'>): boolean => unsure.every((one) => one === 'few_trades');
export const slowerWords = (a: Pick<FollowAnswer, 'unsure'>): string =>
  isWorst(a) ? 'If you were slower, at worst' : `If slower, at worst ${BY_KNOWN}`;
/** What the worst end of one other beginning rests on, where it isn’t sure. */
export const startRests = (a: Pick<FollowAnswer, 'unsure' | 'money'>, one: FollowAnswer['starts'][number]): string =>
  isWorst(a) && (one.gain || cmp(one.least, a.money) <= 0) ? '' : ` ${BY_KNOWN}`;
/** How many of the other beginnings ended above, in two pieces: the number, and what it counts. */
export function startsWords(a: Pick<FollowAnswer, 'starts' | 'money'>): readonly [lit: string, rest: string] {
  const { sure, known } = wonOf(a),
    of = `of ${a.starts.length}`;
  return known > sure
    ? [`${known} ${of}`, `days ended above ${dollars(a.money)} ${BY_KNOWN}, ${sure ? `only ${sure}` : 'none'} of them surely.`]
    : [`${sure || 'None'} ${of}`, `days surely ended above ${dollars(a.money)}.`];
}
export function factsOf(a: FollowAnswer): readonly Fact[] {
  if (!a.between) return [];
  const { sure, known } = wonOf(a);
  return [
    a.inBitcoin === null
      ? { name: 'In Bitcoin return', value: 'Unknown', more: 'its price of then is gone' }
      : {
          name: 'In Bitcoin return',
          value: dollars(a.inBitcoin),
          more: 'bought once and left alone',
          heed: cmp(a.inBitcoin, a.between.most) > 0,
        },
    a.starts.length
      ? {
          name: 'Other start dates',
          value: `${known} of ${a.starts.length}`,
          more: `days ${known > sure ? '' : 'surely '}ended above ${dollars(a.money)}${known > sure ? ` ${BY_KNOWN}, ${sure ? `only ${sure}` : 'none'} surely` : ''}${a.few && known === sure && sure > 0 ? ', by the same few trades' : ''}`,
          heed: a.few || sure * 2 < a.starts.length,
        }
      : { name: 'Other start dates', value: 'Unknown', more: 'too few days to compare' },
    ...(a.fall
      ? [
          {
            name: 'Max drawdown',
            value: percent(neg(a.fall.deepest), { up: true }),
            more:
              percent(a.fall.deepest, { up: true }) === percent(a.fall.atMost, { up: true })
                ? 'from your highest point'
                : `for a moment perhaps ${percent(neg(a.fall.atMost), { up: true })}`,
          },
        ]
      : []),
    ...(a.orders
      ? [
          {
            name: 'Closed trades',
            value: count(a.orders.closed),
            more: a.few ? 'too few: it may be luck' : `${count(a.orders.closedWithGain)} with a gain`,
            heed: a.few,
          },
        ]
      : []),
  ];
}

// ---------------------------------------------------------------- the way from theirs to yours

export interface WayRow {
  readonly key: 'theirs' | 'yours' | 'bitcoin' | FollowStep;
  readonly name: string;
  /** Where its bar begins and ends, as gain or loss on the money. */
  readonly from: Dec;
  readonly to: Dec;
  readonly says: string;
  /** Of yours: from the lower to the upper end. */
  readonly range?: FollowRange;
  readonly tone: '' | 'up' | 'down';
}
const STEP = (terms: Pick<FollowTerms, 'delaySeconds'>, limits: string): Readonly<Record<FollowStep, string>> => ({
  not_followed: 'Excluded trades',
  start: 'Existing positions',
  small: 'Too small to copy',
  limits,
  later: terms.delaySeconds === 0 ? 'The price of the same moment' : `Being ${late(terms.delaySeconds)} later`,
  gap: 'Bid-ask spread',
  exchange_fee: 'Exchange fee above theirs',
  /** Paid a little each time, so less was left to grow or to lose: this isn't the amount that was paid. */ app_fee:
    'What INTAFACED’s fee changed',
});
export const STEPS: readonly FollowStep[] = ['not_followed', 'start', 'small', 'limits', 'later', 'gap', 'exchange_fee', 'app_fee'];
/** From what they made, through all that comes off, to what you would have had, and Bitcoin beside it. */
export function wayOf(a: FollowAnswer, terms: Pick<FollowTerms, 'delaySeconds'> & How): readonly WayRow[] {
  if (a.left === null || !a.between || a.began === null) return [];
  const names = STEP(terms, limitName(a, terms)),
    begins = sub(a.began, a.money),
    rows: WayRow[] = [
      {
        key: 'theirs',
        name: a.trader.made === null ? 'Their trades, one to one' : 'Their result',
        from: '0',
        to: begins,
        says: dollars(begins, true),
        tone: toneIn(a, begins),
      },
    ];
  let at = begins;
  if (!usedUp(a))
    for (const [i, { step, amount }] of stepsInCents(a).entries()) {
      const from = at;
      at = add(at, a.steps[i]!.amount);
      if (isZero(amount)) continue;
      rows.push({
        key: step,
        name: names[step],
        from,
        to: at,
        says: dollars(amount, true),
        tone: toneIn(a, amount),
      });
    }
  const mine = gainOf(a.between, a.money);
  rows.push({
    key: 'yours',
    name: 'Your result',
    from: '0',
    to: sub(a.left, a.money),
    range: mine,
    says: gainWords(mine),
    tone: toneFor(a),
  });
  if (a.inBitcoin !== null) {
    const made = sub(a.inBitcoin, a.money);
    rows.push({ key: 'bitcoin', name: 'Bitcoin return', from: '0', to: made, says: dollars(made, true), tone: toneIn(a, made) });
  }
  return rows;
}
/** What comes off a trader's result before it is yours, and why, for whoever waits or can't be told how much it was. */
export const AHEAD = 'Copy trading costs';
/** "1 Oct to 30 Dec 2026", and a single day by its name alone. */
export const spanWords = ({ from, until }: Pick<FollowAnswer, 'from' | 'until'>): string =>
  shortDay(from) === shortDay(until) ? day(until) : `${shortDay(from)} to ${day(until)}`;
export function aheadOf(terms: FollowTerms): readonly { readonly step: FollowStep; readonly name: string; readonly why: string }[] {
  const names = STEP(
      terms,
      terms.size === 'theirs' ? `${terms.stop ? 'No borrowed money' : 'The exchange’s limit'} and your loss limit` : 'Your own limits',
    ),
    WHY: Readonly<Record<FollowStep, string>> = {
      not_followed: 'Coins they hold, and markets that can’t be read here. It counts for them and never for you.',
      start:
        terms.atStart === 'join'
          ? 'You join the trades they are in on your first day, at the price of that day and not at theirs.'
          : 'Trades they are already in on your first day. You wait for their next ones.',
      small: 'With less money than theirs, some of their orders come out smaller than the exchange takes.',
      limits:
        (terms.stop !== null
          ? `No borrowed money: all your trades together never cost more than ${dollars(terms.money)}, also where they borrow.`
          : terms.size === 'theirs'
            ? 'Your trades are as large beside your money as theirs are beside theirs, up to the most the exchange lets you hold. Your loss limit stays.'
            : `At most ${dollars(terms.money)} in each market, so one bad trade of theirs can’t take everything.`) +
        (terms.stop === null ? '' : ` And a stop loss on every order, ${percent(terms.stop)} from its price.`),
      later:
        terms.delaySeconds === 0
          ? 'You buy at their own price. Nobody is that fast, so this is the best there can be.'
          : 'They were first. By the time your order arrives, the price has moved, often against you.',
      gap: 'You buy a little above the price and sell a little below it, each time.',
      exchange_fee: 'You pay the full rate on every order, won or lost. Whoever trades a lot pays less.',
      app_fee: 'Ours, on every order. The trader gets nothing of it.',
    };
  return STEPS.map((step) => ({ step, name: names[step], why: WHY[step] }));
}
/** The lowest and the highest place in the picture, with zero in it. */
export function reach(rows: readonly WayRow[]): FollowRange {
  const all = rows.flatMap((r) => [r.from, r.to, ...(r.range ? [r.range.least, r.range.most] : [])]);
  return { least: all.reduce(min, '0'), most: all.reduce(max, '0') };
}

// ---------------------------------------------------------------- while it is read

/**
 * How long it takes: only what the last ones really took, and nothing where nobody knows. How fast the exchange answers, and how many markets a
 * trader has, changes from hour to hour, so no fixed time would stay true.
 */
export function tookWords(ms: number, { before, lately }: Pick<Extract<FollowState, { is: 'reading' }>, 'before' | 'lately'>): string {
  const line = before > 0 ? 'They are read one after the other. ' : '';
  if (!lately) return line;
  const [least, most] = [Math.floor(lately.least / 60), Math.ceil(lately.most / 60)],
    took =
      most <= 1
        ? 'less than a minute'
        : least === 0
          ? `up to ${many(most, 'minute')}`
          : least === most
            ? many(most, 'minute')
            : `${count(least)} to ${many(most, 'minute')}`,
    last =
      lately.looks === 1
        ? `The last one took ${most <= 1 ? took : `about ${many(Math.max(1, Math.round(lately.most / 60)), 'minute')}`}, once it was its turn.`
        : `The last ${lately.looks} took ${took} each, once it was their turn.`;
  return `${line}${last} ${before === 0 && ms > lately.most * 1000 ? 'This one is taking longer. ' : ''}`;
}
export const clockOf = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const waitsWords = (before: number): string =>
  before > 0 ? `${before === 1 ? 'One other look goes' : `${count(before)} other looks go`} first` : 'It is next';
/** What is certain already, and whose it is. */
export const lastWords = (at: number, now: number): string => {
  const hours = Math.floor((now - at) / 3_600_000);
  return hours < 1 ? 'within the hour' : hours < 48 ? `${many(hours, 'hour')} ago` : `${many(Math.floor(hours / 24), 'day')} ago`;
};
export function certainWords(s: FollowSoFar, now: number): string {
  if (s.trades === 0) return 'No trade of theirs is known in this time.';
  const last = s.lastTradeAt === null ? '' : `, the last one ${lastWords(s.lastTradeAt, now)}`,
    trades = `${many(s.trades, 'trade')} on ${many(s.markets, 'market')} since ${day(s.from)}${last}.`,
    { made, onYourMoney } = s.trader;
  // Without a result there is nothing those trades "took", so they stand first and on their own.
  if (made === null || onYourMoney === null) return `They made ${trades} ${theirsWords(s.trader)}`;
  // Their result can go back further than the trades that are still told of, and then those trades didn't make it alone.
  if (s.madeSince < s.from)
    return `${theirsWords(s.trader)} That counts since ${day(s.madeSince)}. Of their trades only the newest are still told of: ${trades} All of that is theirs.`;
  return `${theirsWords(s.trader)} That took ${trades} All of that is theirs.`;
}
/** What is known of a trader about whom nobody can say more. */
export function knownOf(s: FollowSoFar, why: FollowCannot | null, now: number): readonly Fact[] {
  const { made, onYourMoney } = s.trader;
  // They trade so often that none of it is told of any more: "0 trades, last one none" would say the opposite.
  if (why === 'too_little_known' && s.trades === 0) return [];
  return [
    {
      name: 'Trader return',
      value: made === null ? 'Unknown' : percent(made, { plus: true }),
      more:
        onYourMoney === null
          ? 'the exchange’s record doesn’t say'
          : `${dollars(onYourMoney, true)} on your money${s.madeSince < s.from ? `, since ${day(s.madeSince)}` : ''}`,
    },
    {
      name: why === 'too_little_known' ? 'Their newest trades' : 'Trades still told of',
      value: count(s.trades),
      more: `since ${day(s.from)}`,
    },
    { name: 'Markets', value: count(s.markets), more: 'they traded on' },
    {
      name: 'Last trade',
      value: s.lastTradeAt === null ? 'None' : shortDay(s.lastTradeAt),
      more: s.lastTradeAt === null ? 'in this time' : lastWords(s.lastTradeAt, now),
    },
  ];
}

// ---------------------------------------------------------------- the field and the list

/** Why what stands in the field is no address. Null: nothing stands there. */
export function wrongWords(text: string): string | null {
  const t = text.trim();
  if (!t) return 'Paste the public address of a trader first.';
  const start = /0x([0-9a-z]*)/i.exec(t);
  if (!start)
    return /\.(eth|hl|sol)$/i.test(t)
      ? 'A name can’t be read yet. Paste the address behind it, which begins with 0x.'
      : 'That is no address. A trader’s address begins with 0x and has 40 more letters and digits.';
  const said = start[1]!,
    left = 40 - said.length;
  if (left > 0) return `${many(left, 'character')} ${left === 1 ? 'is' : 'are'} missing: an address has 40 after the 0x.`;
  if (left < 0) return `That is ${many(-left, 'character')} too long: an address has 40 after the 0x.`;
  return 'An address has only digits and the letters a to f after the 0x.';
}
export const termsWords = (t: FollowTerms): string =>
  // Also said while somebody types the amount: "" and "2500." are none yet, and stand as they were typed.
  `${isDec(t.money) ? dollars(t.money) : t.money ? `$${t.money}` : 'no amount yet'}, ${many(t.days, 'day')}, ${lateWords(t.delaySeconds).toLowerCase()}${t.atStart === 'join' ? ', open positions included' : ''}${t.size === 'theirs' ? ', relative size matched' : ''}${t.stop === null ? '' : `, a stop loss ${percent(t.stop)} away`}`;
/** The same in a narrow row, where two looks at one trader have to differ at a glance. */
export const rowTerms = ({ money, days, delaySeconds: s, atStart, size: large, stop }: FollowTerms): string =>
  [
    dollars(money),
    many(days, 'day'),
    s === 0 ? 'at once' : s < 60 ? `${s} s` : `${s / 60} min`,
    ...(atStart === 'join' ? ['joined'] : []),
    ...(large === 'theirs' ? ['as large'] : []),
    ...(stop === null ? [] : [`stop ${percent(stop)}`]),
  ].join(', ');
export function rowWords(r: FollowRow): { readonly says: string; readonly tone: '' | 'up' | 'down' } {
  if (r.state === 'reading') return { says: r.percent ? `${r.percent}%` : 'Waiting', tone: '' };
  if (r.state === 'failed') return { says: 'Not read', tone: '' };
  // The rule it was worked out by is no longer the one a copy trades by.
  if (r.isOld) return { says: 'Open to read again', tone: '' };
  if (isNotToBeFollowed(r.short?.cannot ?? null)) return { says: 'Can’t be followed', tone: '' };
  if (r.short?.cannot === 'no_trades') return { says: 'No trades', tone: '' };
  if (!r.short?.between) return { says: 'Nobody can say', tone: '' };
  if (isLuck({ ...r.short, money: r.terms.money })) return { says: 'Too few trades', tone: '' };
  return { says: rangeWords(r.short.between), tone: toneFor(r.short) };
}
/** What holding brought (above zero) or took. A cost and an income never share a name, and what isn't known is no zero. */
export function heldWords(funding: Dec, isAll = true): readonly [string, string] {
  if (!isAll && isZero(funding)) return ['Holding cost', 'Unknown'];
  const [name, amount] = sign(funding) > 0 ? ['Holding brought you', dollars(funding, true)] : ['Holding cost', size(funding)];
  return [isAll ? name : `${name}, as far as known`, amount];
}
/** For somebody without an address. A place on a list of results is no advice, so it says where addresses stand and stops there. */
export const WHERE = 'No address yet? Every account on Hyperliquid is public. These aren’t recommendations.';
export const ELSEWHERE =
  'Hyperliquid’s explorer and its lists of results show the address behind each account, which begins with 0x: copy it from there.';
export const QUIET = 'This only reads what is public. Nothing here follows anybody or sends an order.';
/** The same where somebody can be followed. */
export const QUIET_FOLLOWS = 'This reads what is public. Only a copy that you say yes to trades, and never with real money.';
/** The whole answer as somebody passes it on, with what it can't say. The address stays out: whom they look at is their business. */
export const toldWords = (a: FollowAnswer): string => [...a.says, ...(a.unknown[0] ? [a.unknown[0]] : [])].join('\n');
