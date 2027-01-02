/** One trade in words, said once for the Mac, the phone and the desk: what it is, what was asked for, what each step did and what it made. */
import { add, cmp, isZero, neg, sub } from '../../base/dec.ts';
import { stopCap, stopNoun } from '../../base/stop-words.ts';
import type { Dec, Market } from '../../plug.ts';
import type { Deal, DealAsk, DealExit, DealOrder, DealStep } from '../../plug/deal.ts';
import { cut } from './cents.ts';
import { booked, digitsOf } from './cents-of.ts';
import { day, hour, long, plain } from './kit.tsx';
import { cash, many, priced } from './figure.ts';

export const PENDING_CONFIRMATION = 'Awaiting exchange confirmation. Don’t resubmit. We’ll check the status without sending it again.';

export interface Said {
  /** The step's own id, for the list. */
  id: string;
  at: number;
  /** One of the signs: it says without colour what kind of step it was. */
  sign: string;
  words: string;
  more: string;
  /** What it brought or cost, with its sign. */
  figure: Dec | null;
  warn: boolean;
  /** What was typed for it, where that is known. */
  typed?: string | null;
}
const big = (b: string, size: Dec): string => `${many(size, 8)} ${b}`;
const join = (...all: readonly (string | false | null | undefined)[]): string => all.filter(Boolean).join(' · ');
const sentence = (t: string): string => t.replace(/[.\s]+$/, '');

/** A price that is known is said, also while nobody has read yet how finely its market writes them. */
export const at = (m: Market | null, v: Dec | null): string => (m || v === null ? priced(m, v) : many(v, 8));
/** "0.02 ETH at market", "all of it at 3,400 or better". */
export const askedOf = (a: DealAsk, b: string, m: Market | null): string =>
  `${a.size === null ? 'all of it' : big(b, a.size)} ${a.price ? `at ${at(m, a.price)} or better` : 'at market'}`;

/** The steps' fees come to the trade's own, as both are written. */
const feeDigits = (d: Deal): number =>
  digitsOf(
    d.steps.flatMap((x) => (x.what === 'order' ? [x.fee] : [])),
    d.fees,
  );
function orderWords(s: DealOrder, d: Deal, b: string, m: Market | null): Omit<Said, 'id' | 'at'> {
  const against = d.side !== null && (s.side === 'buy') !== (d.side === 'long'),
    first = d.steps.find((x) => x.what === 'order') === s,
    what = against ? 'Close' : first ? 'Order' : 'Order to add',
    cut = s.asked?.cutTo && `the exchange cut it to ${big(b, s.asked.cutTo)}`,
    asked = s.asked ? join(askedOf(s.asked, b, m), cut) : null;
  if (!s.did || !s.price) {
    const none = { figure: null, warn: false, sign: 'clock' };
    switch (s.state) {
      case 'unanswered':
        return { ...none, warn: true, words: `${what} sent, no answer yet`, more: join(asked, 'we are asking, it isn’t sent again') };
      case 'reads':
        return { ...none, words: `${what} taken`, more: join(asked, 'what filled is being read') };
      case 'waits':
        return { ...none, words: `${what} waits`, more: asked ?? '' };
      case 'refused':
        return { ...none, sign: 'warn', warn: true, words: `${what} sent, then rejected`, more: join(asked, s.why && sentence(s.why)) };
      case 'cancelled':
        return {
          ...none,
          sign: 'shut',
          words: `${what} sent, later cancelled`,
          more: join(asked, 'nothing filled', s.why && sentence(s.why)),
        };
      case 'unknown':
        return {
          ...none,
          sign: 'warn',
          warn: true,
          words: `${what} isn’t listed any more`,
          more: join(asked, 'nothing of it filled here'),
        };
      default:
        return { ...none, sign: 'shut', words: `${what} filled nothing`, more: asked ?? '' };
    }
  }
  const by = { stop: ` by its ${stopNoun(d.side)}`, target: ' at take profit', liquidation: ' by liquidation', hand: '', unknown: '' }[
      s.by
    ],
    /** What was open before it, and so how much of that it took. */
    before = s.left === null ? null : add(s.left, s.size),
    /** The exchange takes whole steps only, so half of 0.97 is 0.48. */
    off = before === null ? null : sub(add(s.size, s.size), before),
    half = off !== null && cmp(off.startsWith('-') ? neg(off) : off, m?.sizeStep ?? '0') <= 0,
    words =
      s.did === 'opened'
        ? 'Opened'
        : s.did === 'added'
          ? 'Added'
          : s.did === 'closed'
            ? `Closed${by}`
            : `Closed ${half ? 'half' : 'a part'}${by}`,
    all = s.asked?.cutTo ?? s.asked?.size,
    rest = s.asked?.remaining ?? (all && cmp(all, s.size) > 0 ? sub(all, s.size) : null),
    left = rest && (s.state === 'waits' ? `${big(b, rest)} still waits` : `the other ${big(b, rest)} didn’t fill`),
    slow = s.sentAt !== undefined && s.at - s.sentAt > 60_000 && `sent ${day(s.sentAt)}, ${hour(s.sentAt)}`;
  return {
    sign: s.did === 'opened' || s.did === 'added' ? 'in' : 'out',
    words,
    more: join(
      `${big(b, s.size)} at ${at(m, s.price)}`,
      s.parts > 1 && `${s.parts} parts`,
      cut,
      left,
      slow,
      `fee ${booked(s.fee, false, feeDigits(d))}`,
      s.did === 'made smaller' && s.left !== null && `${big(b, s.left)} left`,
    ),
    figure: s.brings,
    warn: s.by === 'liquidation',
  };
}
function exitWords(s: DealExit, d: Deal, b: string, m: Market | null): Omit<Said, 'id' | 'at'> {
  const n = s.what === 'stop' ? stopCap(d.side) : 'Take profit',
    price = at(m, s.to ?? s.from),
    base = { sign: s.what === 'stop' ? 'pin' : 'check', figure: null, warn: false },
    part = s.covers ? `for ${big(b, s.covers)} of it` : '';
  if (s.state === 'refused')
    return { ...base, sign: 'warn', warn: true, words: `${n} at ${price} turned down`, more: s.why ? sentence(s.why) : '' };
  if (s.state === 'unanswered')
    return {
      ...base,
      sign: 'clock',
      warn: true,
      words: s.to ? `${n} at ${price}, no answer yet` : `${n} taken off, no answer yet`,
      more: 'we are asking',
    };
  if (s.state === 'cancelled')
    return { ...base, words: `${n} set at ${price}`, more: join(part, 'it doesn’t stand any more, and nobody says since when') };
  if (s.to === null) return { ...base, sign: 'shut', words: `${n} taken off`, more: `it was at ${price}` };
  if (s.from !== null) return { ...base, words: `${n} moved to ${price}`, more: join(`from ${at(m, s.from)}`, part) };
  return { ...base, words: `${n} set at ${price}`, more: part };
}
export function saidOf(s: DealStep, d: Deal, b: string, m: Market | null): Said {
  const own = { id: s.id, at: s.at };
  switch (s.what) {
    case 'order':
      return { ...own, ...orderWords(s, d, b, m) };
    case 'stop':
    case 'target':
      return { ...own, ...exitWords(s, d, b, m) };
    case 'leverage': {
      const words = `Leverage ${many(s.leverage)}×`;
      return {
        ...own,
        sign: 'line',
        words: s.state === 'done' ? words : s.state === 'refused' ? `${words} turned down` : `${words}, no answer yet`,
        more:
          s.state === 'refused' && s.why
            ? sentence(s.why)
            : s.marginMode === 'isolated'
              ? 'its margin stands alone'
              : 'it shares your margin',
        figure: null,
        warn: s.state !== 'done',
      };
    }
    case 'margin': {
      const out = s.amount.startsWith('-'),
        words = `${cash(out ? neg(s.amount) : s.amount)} margin ${out ? 'taken out' : 'put in'}`;
      return {
        ...own,
        sign: out ? 'out' : 'in',
        words: s.state === 'done' ? words : s.state === 'refused' ? `${words}: turned down` : `${words}: no answer yet`,
        more: s.state === 'refused' && s.why ? sentence(s.why) : '',
        figure: null,
        warn: s.state !== 'done',
      };
    }
    case 'words':
      return {
        ...own,
        sign: s.state === 'unanswered' ? 'clock' : 'warn',
        words: sentence(plain(s.words)),
        more: '',
        figure: null,
        warn: true,
      };
  }
}

export const nameOf = (d: Deal, b: string): string => (d.side ? `${b} ${d.side}` : `${b} order`);
/** One line on where it stands, under its name. */
export function standsOf(d: Deal): string {
  switch (d.is) {
    case 'sent':
      return d.asks ? 'Sent, and there is no answer yet' : 'Sent, and what filled is being read';
    case 'waits':
      return 'It waits for its price';
    case 'nothing':
      return 'It never became a trade';
    case 'open':
      return `Open since ${day(d.openedAt!)}, ${hour(d.openedAt!)}`;
    case 'closed': {
      const one = new Date(d.openedAt!).toDateString() === new Date(d.closedAt!).toDateString();
      return `${day(d.openedAt!)}, ${hour(d.openedAt!)} to ${one ? '' : `${day(d.closedAt!)}, `}${hour(d.closedAt!)}, held ${long(d.closedAt! - d.openedAt!)}`;
    }
  }
}
/** What settled less its fees, with what is still open where that is known. */
export const beforeFunding = (d: Pick<Deal, 'made' | 'fees' | 'settlementAdjustment'>, open: Dec | null): Dec =>
  add(sub(d.made, d.fees), d.settlementAdjustment ?? '0', open ?? '0');
/** What it made, line by line, so that the last is the sum of the others, also as they are written. `open`: what the exchange says is still open, at the price of now. */
export function sumOf(d: Deal, open: Dec | null): readonly { name: string; value: Dec | null; says: string; whole?: true }[] {
  if (d.is !== 'open' && d.is !== 'closed') return [];
  const parts = [
    ...(d.is === 'closed' || !isZero(d.made) ? [{ name: d.is === 'closed' ? 'By its price' : 'Closed so far', value: d.made }] : []),
    ...(d.is === 'open' && open ? [{ name: 'Still open, at the price of now', value: open }] : []),
    ...(d.settlementAdjustment === undefined ? [] : [{ name: 'Collateral adjustment', value: d.settlementAdjustment }]),
    { name: 'Fees', value: neg(d.fees) },
    ...(d.funding === null ? [] : [{ name: 'Funding', value: d.funding }]),
  ];
  const values = (all: readonly { value: Dec }[]) => all.map((x) => x.value);
  const written = (all: readonly { name: string; value: Dec; whole?: true }[], least: number) =>
    all.map((x) => ({ ...x, says: booked(x.value, true, least) }));
  // Without its funding there is no result. What it made before funding is exact, and is called that.
  if (d.net === null) {
    const before = d.is === 'closed' || open ? beforeFunding(d, open) : null;
    const known = before === null ? parts : [...parts, { name: 'Before funding', value: before, whole: true as const }];
    const least = before === null ? 2 : digitsOf(values(parts), before);
    return [...written(known, least), { name: 'Funding', value: null, says: 'not known' }];
  }
  if (d.is === 'closed') return written([...parts, { name: 'What came out', value: d.net, whole: true }], digitsOf(values(parts), d.net));
  if (!open) return written(parts, 2);
  // The same unrounded result feeds the headline and the breakdown. Show more digits when cents would hide a difference.
  const all = add(d.net, open);
  const least = [2, 4, 6].find((n) => cmp(add(...parts.map((x) => cut(x.value, n))), cut(all, n)) === 0) ?? 6;
  return written([...parts, { name: 'All of it now', value: all, whole: true }], least);
}
