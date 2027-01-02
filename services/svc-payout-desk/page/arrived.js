/** What of a payout really arrived. A list says what was meant; a payment can come back, because USDC refuses the address. Then the list's total is not what was paid. */
import { D } from './money.js';
import { read_ } from './shared.js';

/** From the service's `result`, which stands in its list as well as in one payout. Before anything is paid it is what the list says. */
export function arrived(q) {
  const r = q.state === 'paid' ? q.result : null;
  return {
    people: r ? r.paidPeople : q.people,
    amount: r ? r.paid : q.total,
    back: r ? r.returnedPeople : 0,
    returned: r ? r.returned : '0',
  };
}
/** Every line of a draft is right, and all that is missing is a second person who approves. */
export const lacksSecond = (p) => {
  const errors = p.problems.filter((x) => x.level === 'error');
  return p.state === 'draft' && errors.length > 0 && errors.every((x) => x.code === 'second_approver_needed');
};
/** The service gives no total as long as anything is wrong. Where each line is right, the lines have it. */
export const totalOf = (p) => (lacksSecond(p) ? D.say(p.lines.reduce((sum, l) => sum + D.of(l.amount), 0n)) : p.total);
/** What the amounts that can be read add up to, and how many can't be. `of`: another amount that stands in a line now, or null when that can't be read. */
export function readable(p, of = (l) => read_(l, p)) {
  const all = p.lines.map(of),
    known = all.filter((a) => a !== null);
  return { sum: D.say(known.reduce((sum, a) => sum + D.of(a), 0n)), known: known.length, missing: all.length - known.length };
}
/** "13 of 14 paid, 1 came back" */
export function paidWords(q) {
  const { people, back } = arrived(q);
  if (!back) return 'Paid';
  return people
    ? `${people} of ${q.people} paid, ${back} came back`
    : q.people === 1
      ? 'Came back, not paid'
      : `Nobody paid, all ${back} came back`;
}
/** "instead of the one that came back", for the payout that takes the place of what came back in `from`. */
export const insteadWords = (from) => {
  const { back } = arrived(from);
  return `instead of the ${back === 1 ? 'one' : back} that came back`;
};
/** Everybody who was paid, with all they got, from the lines of the paid payouts. A new address with the same name is the same person only to the eye, so it stands by itself. */
export function perPerson(paid) {
  const all = new Map();
  for (const p of paid)
    for (const l of p.lines)
      if (l.state === 'paid') {
        const k = l.address.toLowerCase(),
          x = all.get(k) ?? { address: l.address, name: l.name, sum: 0n, times: 0 };
        x.sum += D.of(l.amount);
        x.times++;
        all.set(k, x);
      }
  return [...all.values()].sort((a, b) => (a.sum < b.sum ? 1 : a.sum > b.sum ? -1 : 0));
}
