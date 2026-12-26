/**
 * EVERY SENTENCE OF THE READING, in one place: change the words here, and no sum changes. Each gets the figures it may say and nothing else.
 * Plain words, no advice, no judgement, and never that a stop would have saved an amount: a stop can trigger without filling.
 * `HOW` says how something was counted, `PRESS` what a press opens.
 */
import { roundScaled, SCALE, str, ZERO, type Scaled } from '../../../data/decimal';
import { dayDate } from '../../../shared/time';
import * as format from '../../base/format';
import { stopNoun } from '../../base/stop-words';
import type { Dec, Side, WhatIf } from '../../plug';
import { shown } from '../orders/words';
import { some } from '../risk/words';

/** "$17,466.38": to the cent, as it stands on every other screen, and without its sign. */
export const money = (value: Scaled): string => `$${format.money(str(value < ZERO ? -value : value))}`;
/** "$200": a limit as somebody would set it. */
const whole = (value: Scaled): string => money(value).replace(/\.00$/, '');
/** "about $1,240": what a move would do, which nobody knows to the cent before it happens. */
export const about = (value: Scaled): string => {
  const bare = value < ZERO ? -value : value;
  return `about ${bare >= 10n * SCALE ? whole(roundScaled(bare, 0)) : money(bare)}`;
};
/** "24%", "3.4%", "under 0.1%" */
export const share = (value: Scaled): string =>
  value < SCALE / 1000n ? 'under 0.1%' : `${str(roundScaled(value * 100n, value >= SCALE / 10n ? 0 : 1))}%`;
/** "0.045%": what a fee is, three places as the exchange writes it. */
const rate = (value: Scaled): string => `${str(roundScaled(value * 100n, 3))}%`;
/** "2.4 times", "3 times" */
const fold = (value: Scaled) => `${str(roundScaled(value, 1))} times`;
const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = (n: number) => COUNT[n] ?? shown(String(n));
const upper = (words: string) => words.replace(/^./, (one) => one.toUpperCase());
const Count = (n: number) => upper(count(n));
/** "1 fill", "2,077 fills" */
const numbered = (n: number, what: string) => some(n, what).replace(/^\d+/, (one) => shown(one));
/** "40 seconds", "12 minutes", "3 hours", "2 days": the nearest whole one, and halves where there are few. */
export function lasting(ms: number): string {
  const units = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
    ['second', 1000],
  ] as const;
  const [name, unit] = units.find(([, size]) => ms >= size * 1.5) ?? units[3];
  const many = ms / unit < 4 ? Math.round((ms / unit) * 2) / 2 : Math.round(ms / unit);
  return some(Math.max(many, unit === 1000 ? 1 : many), name);
}
/** "made $40.00", "lost $12.50" */
const did = (value: Scaled) => (value < ZERO ? `lost ${money(value)}` : `made ${money(value)}`);
const beside = (rest: Scaled, name: string) => `${name} ${did(rest)}.`;
export const sinceWords = (at: number) => `since ${dayDate(at)}`;

// ---------------------------------------------------------------- what stands open now

export const lateWords = (one: { coin: string; price: Dec; side?: Side }, borrowed = false) =>
  `${borrowed ? 'The' : 'Your'} ${one.coin} ${stopNoun(one.side)} at ${shown(one.price)} comes after its liquidation.`;
export const limitWords = (one: { coin: string; side?: Side }, borrowed = false) =>
  `${borrowed ? 'The' : 'Your'} ${one.coin} ${stopNoun(one.side)} could trigger without filling.`;
export const nearWords = (one: { coin: string; room: Scaled }, borrowed = false) =>
  `${one.coin} is ${share(one.room)} from ${borrowed ? '' : 'your '}liquidation.`;
export const oftenHow = (one: { coin: string; side: Side; times: number; days: number }) =>
  `${one.coin} ${one.side === 'long' ? 'fell' : 'rose'} that far in one day ${
    one.times === 0 ? 'never' : one.times === 1 ? 'once' : `${count(one.times)} times`
  } in the last ${one.days} days, from one day’s close to the next.`;
type Against = { readonly coin: string; readonly side: Side; readonly way: 'falls' | 'rises'; readonly cost: Scaled | null };
const MOVES = { falls: 'fall', rises: 'rise' } as const;
export const noStopWords = (one: Against, borrowed = false) =>
  `${borrowed ? 'The' : 'Your'} ${one.coin} ${one.side} has no ${stopNoun(one.side)}.${one.cost === null ? '' : ` A 5% ${MOVES[one.way]} costs ${about(one.cost)}.`}`;
/** "Only 7.95 of your 130.34 ANT short have an auto-close, at 158.80." The rest is said with it, because that is what can go. */
export const partStopWords = (one: { coin: string; side: Side; covered: Dec; size: Dec; at: Dec }, borrowed = false) =>
  `Only ${shown(one.covered)} of ${borrowed ? 'the' : 'your'} ${shown(one.size)} ${one.coin} ${one.side} have an ${stopNoun(one.side)}, at ${shown(one.at)}.`;
export const countHow = (one: { none: number; of: number; side?: Side | 'mixed' }) => {
  const w = one.side === 'short' ? 'auto-close' : one.side === 'mixed' ? 'auto-sell or auto-close' : 'auto-sell';
  return one.none === one.of
    ? `None of your ${count(one.of)} open trades has an ${w}.`
    : `${Count(one.none)} of your ${count(one.of)} open trades ${one.none === 1 ? 'has' : 'have'} no ${w}.`;
};
export const manyWords = (one: { trades: number; none: number; largest: string; side?: Side | 'mixed' }) => {
  const w = one.side === 'short' ? 'auto-close' : one.side === 'mixed' ? 'auto-sell or auto-close' : 'auto-sell';
  return `${one.trades} trades, ${one.none === one.trades ? 'all' : one.none} without an ${w}. The largest is ${one.largest}.`;
};
export const manyHow = (one: Against) =>
  one.cost === null
    ? HOW.stops
    : `If ${one.coin} ${one.way} 5%, your ${one.side} without an ${stopNoun(one.side)} costs ${about(one.cost)}.`;

type Ends = WhatIf['positions'][number]['ends'];
/** "3.8557 BTC held" */
export const heldName = (amount: Scaled, coin: string) => `${shown(str(roundScaled(amount, 5, 'down')))} ${coin} held`;
const onTheWay = (fills: number) => (fills === 1 ? 'an order on the way' : `${count(fills)} orders on the way`);
/** "If BNB falls 5%, after an order on the way" */
export const costName = (one: { coin: string; way: 'falls' | 'rises'; fills: number }) =>
  `If ${one.coin} ${one.way} 5%${one.fills > 0 ? `, after ${onTheWay(one.fills)}` : ''}`;
/** `fills`: how many of their waiting orders fill on the way. What they add or close is in the figure, so it is never called the target's alone. */
type There = { readonly side: Side; readonly ends: Ends; readonly fills: number };
export const tradeName = ({ side, ends, fills }: There) => {
  const at = ends === 'stop' ? `its ${stopNoun(side)}` : ends === 'target' ? 'its target' : null;
  const orders = fills === 0 ? null : onTheWay(fills);
  if (ends === 'liquidation') return `${upper(side)}, liquidated`;
  return `${upper(side)}${orders ? `, after ${orders}${at ? ` and ${at}` : ''}` : at ? `, at ${at}` : ''}`;
};
const UNSURE = ' That the exchange closes a trade by force on the way can’t be ruled out.';
/** The move that hurts. `coins`: what the coins they own of it do on the way. Null: they own none. `change`: all of it together, below zero. */
type Moved = There & {
  coin: string;
  way: 'falls' | 'rises';
  percent: number;
  change: Scaled;
  trade: Scaled;
  coins: Scaled | null;
  unsure: boolean;
};
export const ifWords = (one: Moved): string => `${moved(one)}${one.unsure ? UNSURE : ''}`;
function moved(one: Moved): string {
  const start = `If ${one.coin} ${one.way} ${one.percent}%`;
  if (one.coins === null) {
    if (one.fills === 0 && one.ends === 'stop')
      return `${start}, your ${one.side} ends at its ${stopNoun(one.side)}, ${about(one.change)} below now.`;
    if (one.ends === 'liquidation') return `${start}, your ${one.side} is liquidated and you’d lose ${about(one.change)}.`;
    return `${start}, your ${one.side} costs ${about(one.change)}.`;
  }
  if (one.side === 'long') return `${start}, your ${one.coin} and your long cost ${about(one.change)} together.`;
  if (one.way === 'rises') return `${start}, your short costs ${about(one.change)} more than your ${one.coin} makes.`;
  if (one.fills > 0 || one.trade <= ZERO) return `${start}, you’d lose ${about(one.change)} on it, your short and its orders counted in.`;
  if (one.ends === 'target') return `${start}, you’d lose ${about(one.change)} on it, even if your short fills at its target.`;
  return `${start}, you’d still lose ${about(one.change)} on it. Your short makes ${about(one.trade)} of it back.`;
}
export function everythingWords(one: {
  way: 'falls' | 'rises';
  percent: number;
  lost: Scaled;
  stops: number;
  targets: number;
  gone: number;
  unsure: boolean;
}): string {
  const would = (n: number, does: string, where: string) =>
    n ? [`${count(n)} would ${does}${where && ` at ${n === 1 ? 'its' : 'their'} ${where}`}`] : [];
  const targets = would(one.targets, 'end', 'target');
  const ends = [
    ...would(one.gone, 'be liquidated', ''),
    ...would(one.stops, 'end', 'auto-exit'),
    // "two would end at their stop and one at its target": said once for both
    ...(one.stops ? targets.map((words) => words.replace(' would end', '')) : targets),
  ];
  const trades = ends.length ? ` Of your trades, ${ends.length > 1 ? `${ends.slice(0, -1).join(', ')} and ${ends.at(-1)}` : ends[0]}.` : '';
  return `If everything ${one.way} ${one.percent}%, you’d lose ${about(one.lost)}.${trades}${one.unsure ? UNSURE : ''}`;
}
export const evenWords = (one: { coin: string; side: Side; lost: Scaled }) =>
  `Close your ${one.coin} ${one.side} at its entry and you’d still be down ${money(one.lost)}.`;
export const evenHow = (one: { covers: Dec; away: Scaled }) => `${shown(one.covers)} covers every cost, ${rate(one.away)} from your entry.`;

// ---------------------------------------------------------------- the last weeks

/** `day`: "today", "yesterday", "22 Dec". */
export const lastWords = (one: { coin: string; side: Side; result: Scaled; day: string }) =>
  `No trade open now. Your last one: ${one.coin} ${one.side}, closed ${one.day}, ${one.result < ZERO ? '−' : '+'}${money(one.result)}.`;
/** `month`: "this month", "in November". */
export const bestWords = (one: { coin: string; side: Side; made: Scaled; month: string }) =>
  `Your best trade ${one.month}: ${one.coin} ${one.side}, +${money(one.made)}.`;
export const feesWords = (one: { fees: Scaled }) => `You paid ${money(one.fees)} in fees this week.`;

// ---------------------------------------------------------------- how somebody trades

/** `since`: where older trades are missing, a sum of all of them says from when on. */
const reaching = (since: number | null, words: string) =>
  since === null ? words : `Since ${dayDate(since)} ${words.replace(/^./, (one) => one.toLowerCase())}`;
/** `coins`: they bought or sold coins as well, which these sums leave out and Activity doesn't, so the sentence says which trades it means. */
export const costsWords = (one: {
  made: Scaled;
  fees: Scaled;
  funding: Scaled;
  left: Scaled;
  since: number | null;
  coins?: boolean;
}): string => {
  const trades = one.coins ? 'Your futures trades' : 'Your trades';
  const both = one.funding < ZERO;
  const cost = both ? one.fees - one.funding : one.fees;
  const took = `${both ? 'Fees and funding' : 'Fees'} took ${money(cost)}`;
  const more = one.funding > ZERO ? `, funding brought ${money(one.funding)}` : '';
  if (one.made > ZERO && one.left >= ZERO)
    return reaching(
      one.since,
      `${trades} made ${money(one.made)} before costs. ${took} of it, ${share((cost * SCALE) / one.made)}${more}.`,
    );
  if (one.made > ZERO)
    return reaching(one.since, `${trades} made ${money(one.made)} before costs. ${took}${more}, so they lost ${money(one.left)}.`);
  const lost = `${trades} lost ${money(one.left)}${one.since === null ? '' : ` ${sinceWords(one.since)}`}.`;
  // funding that came in makes the loss smaller, so the fees can be more than what is left of it
  if (one.funding > ZERO) return `${lost} They paid ${money(cost)} in fees, and funding brought ${money(one.funding)}.`;
  return `${lost} ${money(cost)} of it is ${both ? 'fees and funding' : 'fees'}.`;
};
export const quickWords = (one: { minutes: number; before: Scaled; after: Scaled }) =>
  `Trades you closed within ${one.minutes} minutes made ${money(one.before)} before fees, and lost ${money(one.after)} after them.`;
export const marketWords = (one: { part: Scaled; paid: Scaled; less: Scaled }) =>
  `${share(one.part)} of what you opened took the market’s price, at ${rate(one.paid)} in fees. Your orders that waited ${
    one.less < ZERO ? `got ${rate(-one.less)} back` : `paid ${rate(one.less)}`
  }.`;

export const carriesWords = (one: { coin: string; made: Scaled; rest: Scaled; whole: Scaled }) =>
  one.rest < ZERO
    ? `${one.coin} made you ${money(one.made)}. Everything else together lost ${money(one.rest)}.`
    : `${one.coin} made ${money(one.made)} of the ${money(one.whole)} your trades made.`;
export const eatsWords = (one: { coin: string; lost: Scaled; rest: Scaled; whole: Scaled; trades: number }) =>
  one.rest > ZERO
    ? `${one.coin} cost you ${money(one.lost)} over ${some(one.trades, 'trade')}. Everything else together made ${money(one.rest)}.`
    : `${one.coin} is ${money(one.lost)} of the ${money(one.whole)} your trades lost.`;
const SIDES: Record<Side, string> = { long: 'longs', short: 'shorts' };
export const sideWords = (one: { made: Side; plus: Scaled; minus: Scaled; since: number | null }) =>
  reaching(
    one.since,
    `Your ${SIDES[one.made]} made ${money(one.plus)}. Your ${SIDES[one.made === 'long' ? 'short' : 'long']} lost ${money(one.minus)}.`,
  );
export const heldWords = (one: { than: string; long: Scaled; short: Scaled }) =>
  one.long < ZERO
    ? `Trades you held longer than ${one.than} lost ${money(one.long)}. ${beside(one.short, 'The shorter ones')}`
    : `Trades you closed within ${one.than} lost ${money(one.short)}. ${beside(one.long, 'The longer ones')}`;
export const holdWords = (one: { won: number; lost: number }) =>
  one.lost > one.won
    ? `You usually hold a losing trade for ${lasting(one.lost)} and a winning one for ${lasting(one.won)}.`
    : `You usually hold a winning trade for ${lasting(one.won)} and a losing one for ${lasting(one.lost)}.`;

export const rightAfterWords = (one: { minutes: number; trades: number; lost: Scaled; rest: Scaled }) =>
  `${Count(one.trades)} trades you opened within ${one.minutes} minutes of a loss lost ${money(one.lost)}. ${beside(one.rest, 'All the others')}`;
export const largerWords = (one: { more: Scaled; result: Scaled }) =>
  `After a loss your next trade is usually ${share(one.more)} larger than after a win. Those trades ${did(one.result)}.`;
export const badDayWords = (one: { limit: Scaled; lost: Scaled; days: number }) =>
  `On ${count(one.days)} days you were ${whole(one.limit)} down and went on. What you opened after that lost ${money(one.lost)} more.`;
export const busyWords = (one: { more: number; lost: Scaled; rest: Scaled; days: number }) =>
  `On days with more than ${count(one.more)} trades you lost ${money(one.lost)}. ${beside(one.rest, 'On the others you')}`;
export const addedWords = (one: { trades: number; won: number; result: Scaled; rest: Scaled }) =>
  one.won * 2 > one.trades
    ? `You added to ${count(one.trades)} trades while they were behind. ${Count(one.won)} of them came back, and together they still lost ${money(one.result)}.`
    : `You added to ${count(one.trades)} trades while they were behind. Together they lost ${money(one.result)}. ${beside(one.rest, 'The rest')}`;
export const largestWords = (one: { lost: Scaled; rest: Scaled }) =>
  `Your largest fifth of trades lost ${money(one.lost)}. ${beside(one.rest, 'The smaller ones')}`;

export const winsWords = (one: { won: Scaled; needs: Scaled; ratio: Scaled; left: Scaled }) => {
  if (one.left >= ZERO)
    return `You lose ${share(SCALE - one.won)} of your trades and still make money: a win brings ${fold(one.ratio)} what a loss costs.`;
  if (one.won * 2n >= SCALE)
    return `You win ${share(one.won)} of your trades, but a loss costs ${fold((SCALE * SCALE) / one.ratio)} what a win brings.`;
  return `You win ${share(one.won)} of your trades. At the size of your wins and losses, ${share(one.needs)} would break even.`;
};
export const fewLossesWords = (one: { many: number; lost: Scaled; others: number; left: Scaled; without: Scaled }) =>
  one.left < ZERO && one.without > ZERO
    ? `Your ${count(one.many)} largest losses cost ${money(one.lost)}. Everything else together made ${money(one.without)}.`
    : `Your ${count(one.many)} largest losses cost ${money(one.lost)}, more than your ${shown(String(one.others))} other losses together.`;
export const fewWinsWords = (one: { many: number; won: Scaled; without: Scaled }) =>
  `${Count(one.many)} ${one.many === 1 ? 'trade' : 'trades'} made ${money(one.won)}. Everything else together lost ${money(one.without)}.`;
export const backWords = (one: { top: Scaled; at: number; gone: Scaled; by: number }) =>
  `By ${dayDate(one.at)} your trades were up ${money(one.top)}. By ${dayDate(one.by)} ${money(one.gone)} of it was gone.`;
export const liquidatedWords = (one: { trades: number; lost: Scaled; part: Scaled; since: number | null }) =>
  `${Count(one.trades)} of your trades${one.since === null ? '' : ` ${sinceWords(one.since)}`} ended in a liquidation. ${
    one.trades === 1 ? 'It' : 'They'
  } cost ${money(one.lost)}, ${share(one.part)} of all you lost${one.since === null ? '' : ' in that time'}.`;

// ---------------------------------------------------------------- how far the past reaches

/** "2,077 fills since 26 September" */
export const pastWords = (one: { fills: number; since: number | null }) =>
  one.since === null || one.fills === 0 ? 'No fills yet' : `${numbered(one.fills, 'fill')} ${sinceWords(one.since)}`;
export const fewWords = (trades: number, needs: number) =>
  `${trades === 0 ? 'No closed trade yet' : numbered(trades, 'closed trade')}. How you trade can be read from about ${needs} on.`;
export const WITH_COPY = 'What was traded before comes along with the copy.';
/** What a trade came to holds the funding it paid, so without that it isn't told. */
export const fundingWords = (at: number) => `What you paid in funding is known only ${sinceWords(at)}, so older trades can’t be counted.`;

/** `moving`: what it cost to move money. `coins`: some were bought or sold, which is no trade and in none of the sums. */
export const bookedHow = (one: { moving: Scaled; coins: boolean }) =>
  `${HOW.booked}${one.moving > ZERO ? ` There the ${money(one.moving)} for moving money is among the fees too.` : ''}${
    one.coins ? ' The coins you bought and sold aren’t counted in, and neither are their fees.' : ''
  }`;
export const lateHow = (side: Side) => `The exchange would close the trade by force before the price gets to the ${stopNoun(side)}.`;
/** How it was counted. */
export const HOW = {
  late: 'The exchange would close the trade by force before the price gets to the auto-sell or auto-close.',
  limit: 'It is a limit order, so a fast move can jump over it.',
  now: 'As it is now.',
  stops: 'Read from the orders that wait at the exchange now.',
  look: 'From the prices of now and before fees, assuming each order fills at its price.',
  unpriced: 'From the prices of now and before fees, assuming each order fills at its price. Coins without a price now aren’t counted.',
  trade: 'With its fees and funding.',
  week: 'Everything you paid in fees since Monday, the same as in Activity.',
  booked: 'Everything that was booked in your trades, the same as in Activity.',
  closed: (n: number) => `${numbered(n, 'closed trade')}, with their fees and funding.`,
  compared: (n: number, of: number) =>
    `${shown(String(n))} of ${numbered(of, 'closed trade')}, with their fees and funding. It was so in the older half of them and in the newer one.`,
  added: (n: number, of: number) => `${HOW.compared(n, of)} At least a quarter of each was added while it was behind.`,
  middle: (n: number) => `The middle one of each, out of ${numbered(n, 'closed trade')}.`,
  rates: (fees: Scaled) => `In the trades you closed. What was opened at the market’s price cost ${money(fees)} in fees.`,
} as const;
/** What a press opens. */
export const PRESS = {
  walk: 'Can I walk away?',
  stop: 'Set a stop',
  cover: 'Cover all of it',
  price: 'Change the price',
  even: 'Show break-even',
  trade: 'Show trade',
  trades: 'Show these trades',
  fees: 'Show the fees',
  pause: (minutes: number) => `Set a pause of ${minutes} minutes after a loss`,
  dayLoss: (most: Scaled) => `Set a day limit of ${whole(most)}`,
  count: (day: number) => `Set at most ${count(day)} trades a day`,
} as const;
