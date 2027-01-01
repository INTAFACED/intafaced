import type { Dated, Somebody, Wire } from './people.js';
import type { Story } from './story.js';

/** What may leave one person's Spending in any 24 hours, by the card and every other way together, and what may be set aside for bills in that time. */
export const A_DAY = 100_000n;
export const BILLS_A_DAY = 500_000n;
/** Of bills to somebody never paid before, this much together may go within a day of being set up. */
export const TO_SOMEBODY_NEW = 100_000n;
export const OVER_THE_DAY = 'bank.personal_transfer_daily_limit_exceeded';

/** Whether a wire or a bill has taken its money out of free Spending: yes, no, or nobody can say. */
export function outOf(one: Wire | Dated): readonly boolean[] {
  // What comes back is there again up to a quarter of a minute before the transfer itself says so.
  if ('payee' in one && one.payee.token !== 'us' && GONE.includes(one.stage)) return [true, false];
  switch (one.stage) {
    case 'paid':
    case 'submitting':
    case 'accepted':
    case 'on_way':
    case 'arrived':
      return [true];
    case 'cancelled':
    case 'refused':
    case 'returned':
    case 'stopped':
      return [false];
    case 'reserved':
    case 'checking':
      return one.wantsOff ? [true, false] : [true];
    default:
      return [true, false];
  }
}
/** What of a bill at a shop is theirs again, once the shop has given back so many of its rupiah: always as if it had been one refund, rounded down once. */
export const backOf = ({ cents, minor }: Wire, given: bigint): bigint => (cents * given) / minor;
/** What a transfer or a bill at a shop can have cost by now, in cents. */
export function costs(one: Wire): readonly bigint[] {
  const backs = one.stage === 'arrived' ? (one.sale?.backs ?? []) : [];
  let given = new Set([0n]);
  // The shop can have given it while the dollars are still on their way back.
  for (const { took, minor } of backs) if (took !== false) given = new Set([...given].flatMap((sum) => [sum, sum + minor]));
  const all = backs.reduce((sum, { took, minor }) => (took === true ? sum + minor : sum), 0n);
  const isSettled = backs.every(({ took }) => took !== null) && one.sale?.isBack === true;
  const ways = isSettled ? [all] : [...given];
  return outOf(one).flatMap((is) => (is ? ways.map((some) => one.cents - backOf(one, some)) : [0n]));
}
type Ways = Set<bigint>;
const adds = (ways: Ways, all: readonly bigint[]): Ways => new Set([...ways].flatMap((sum) => all.map((one) => sum + one)));

/** Whether something that began at `asked`, and that somebody knew of at `known`, lies within the last day. */
function lately({ nights }: Story, asked: number, known: number | null): readonly boolean[] {
  const night = nights.at(-1);
  if (night === undefined || asked >= night) return [true];
  return known !== null && known < night ? [false] : [true, false];
}
const counted = (cents: bigint, isOut: readonly boolean[], isLate: readonly boolean[]): readonly bigint[] => [
  ...(isOut.includes(true) && isLate.includes(true) ? [cents] : []),
  ...(isOut.includes(false) || isLate.includes(false) ? [0n] : []),
];
/** It left, or its day has come and nobody has said yet whether it did. */
const mayBeGone = (one: Wire | Dated): boolean =>
  one.wasGone !== null || (outOf(one).includes(true) && ('due' in one ? Date.parse(one.due) : one.firstMs) <= Date.now());
const sure = (took: boolean | null): readonly boolean[] => (took === null ? [true, false] : [took]);

/** All that can have left somebody's Spending in the last day, by what happened. Whatever came back didn't leave. `but`: leave this one out. */
export function leftToday(story: Story, who: Somebody, but?: object): Ways {
  let ways = resumedToday(story, who, but);
  for (const one of [...who.spends, ...who.sends, ...who.pays])
    if (one !== but) ways = adds(ways, counted(one.cents, sure(one.took), lately(story, one.asked, one.known)));
  for (const one of who.wires)
    if (one !== but && one.isNow) {
      const when = lately(story, one.asked, one.wasOut);
      // Whether what a shop gave back counts for the day it was paid on, nobody has promised.
      const left = one.sale === undefined || !outOf(one).includes(true) ? [] : costs(one).filter((cents) => cents > 0n);
      ways = adds(ways, [...new Set([...counted(one.cents, outOf(one), when), ...(when.includes(true) ? left : [])])]);
    }
  // Something kept for later that went to somebody new within its first day counts twice: when it was set aside, and with what leaves.
  for (const one of [...who.bills, ...who.wires.filter(({ isNow }) => !isNow)])
    if (one !== but && mayBeGone(one) && lately(story, one.asked, one.wasOut).includes(true)) ways = adds(ways, [0n, one.cents]);
  for (const purchase of story.boughtBy(who)) {
    if (purchase === but) continue;
    const ask = purchase.heard.find(({ notice }) => notice.is === 'ask');
    // What the shop put through by itself later is in there too: it went into the same purchase.
    const when = ask === undefined ? [true, false] : lately(story, ask.first, ask.took === null ? null : ask.last);
    ways = adds(ways, [...new Set(purchase.stands().flatMap(({ held, paid }) => counted(held + paid, [true], when)))]);
  }
  return ways;
}
/**
 * What of today surely was asked for before it left, from Spending and from the wallet together. A purchase that the issuer let through by itself while the
 * bank gave no answer has happened before anybody counted it.
 */
export function askedToday(story: Story, who: Somebody): bigint {
  const isToday = (asked: number, known: number | null): boolean => lately(story, asked, known).every(Boolean);
  let sum = 0n;
  for (const one of [...who.spends, ...who.sends, ...who.pays]) if (one.took === true && isToday(one.asked, one.known)) sum += one.cents;
  for (const one of who.wires) if (one.isNow && outOf(one).every(Boolean) && isToday(one.asked, one.wasOut)) sum += fewest(costs(one));
  for (const purchase of story.boughtBy(who)) {
    const ask = purchase.heard.find(({ notice }) => notice.is === 'ask');
    if (ask?.approved !== true || ask.took !== true || !isToday(ask.first, ask.last)) continue;
    const all = [BigInt(ask.notice.minor), ...purchase.stands().map(({ held, paid }) => held + paid)];
    sum += fewest(all);
  }
  return sum;
}
/** What a freeze had held and they let go counts on the day they said so, also when its money lay aside since before. With bills or with what leaves. */
function resumedToday(story: Story, who: Somebody, but?: object): Ways {
  let ways: Ways = new Set([0n]);
  for (const one of [...who.bills, ...who.wires])
    if (one !== but && one.resumed && lately(story, one.resumed.asked, one.resumed.known).includes(true))
      ways = adds(ways, [0n, one.cents]);
  return ways;
}
/** The same of what was set aside for bills. */
export function setAsideToday(story: Story, who: Somebody, but?: object): Ways {
  let ways = resumedToday(story, who, but);
  for (const one of [...who.bills, ...who.wires.filter(({ isNow }) => !isNow)])
    if (one !== but) ways = adds(ways, counted(one.cents, outOf(one), lately(story, one.asked, one.wasOut)));
  return ways;
}
export const most = (ways: Iterable<bigint>): bigint => [...ways].reduce((a, b) => (a > b ? a : b));
export const fewest = (ways: Iterable<bigint>): bigint => [...ways].reduce((a, b) => (a < b ? a : b));

export const GONE: readonly (string | null)[] = ['paid', 'submitting', 'accepted', 'on_way', 'arrived'];
/** What surely went to people who had never been paid before, all in one day and each within a day of being set up. The most that came together. */
export function toSomebodyNew(story: Story, who: Somebody): bigint {
  const nightOf = (at: number): number => story.nights.filter((night) => night <= at).length;
  const gone = [...who.bills.map((one) => ({ one, to: one.name })), ...who.wires.map((one) => ({ one, to: one.payee.token }))]
    .filter(({ one }) => GONE.includes(one.stage) && one.wasGone !== null)
    .map(({ one, to }) => ({ cents: one.cents, to, set: nightOf(one.asked), left: nightOf(one.wasGone ?? 0) }));
  const new_ = gone.filter(({ to, set, left }) => set === left && !gone.some((other) => other.to === to && other.left < left));
  const days = new Map<number, bigint>();
  for (const { cents, left } of new_) days.set(left, (days.get(left) ?? 0n) + cents);
  return most([0n, ...days.values()]);
}
