/**
 * "I'm leaving", in one market: the stop its trade lacks, and then what waits there and could still open something. The stop goes first, because a trade
 * without one is what hurts somebody who is away. Neither rests on the other: a stop that is turned down keeps no order from being cancelled.
 */
import type { Facts } from './facts';
import type { LeaveHere } from './leave-here';
import { no, plan, type Planned } from './plan';
import { coinOf, shown } from './words';

export function planLeave({ market, orders, stops }: LeaveHere, f: Facts): Planned {
  const coin = coinOf(market);
  const own = stops.find((one) => one.market === market);
  const sets = own ? plan({ do: 'protect', market, stop: own.stop, target: 'keep', nearer: true }, f) : null;
  const ends = orders.length > 0 ? plan({ do: 'cancel', orders, market }, f) : null;
  const made = [sets, ends].flatMap((one) => (one?.ok ? [one.plan] : []));
  const [first, second] = made;
  if (!first) return (sets && !sets.ok && sets) || ends || no('next.nothing_to_do', `There is nothing left to do in ${coin}.`);
  // What one of them can't do is said, and the other still goes.
  const lacks = [
    ...(sets && !sets.ok ? [`${coin} gets no new stop loss: ${sets.refusal.words}`] : []),
    ...(ends && !ends.ok ? [`Nothing is cancelled in ${coin}: ${ends.refusal.words}`] : []),
  ];
  const stop = first.preview.exits?.stop;
  if (!second)
    return { ok: true, plan: { ...first, lacks, ...(stop ? { did: `${coin} stop loss at ${shown(stop)}, for all of it.` } : {}) } };
  const [cancel, ...after] = second.steps;
  return {
    ok: true,
    plan: {
      ...first,
      lacks,
      preview: {
        ...first.preview,
        orderSummary: undefined,
        before: second.preview.before,
        after: second.preview.after,
        problems: [...first.preview.problems, ...second.preview.problems],
        ...(second.preview.waitingExits ? { waitingExits: second.preview.waitingExits } : {}),
      },
      ...(second.frees ? { frees: second.frees } : {}),
      ...(second.keeps ? { keeps: second.keeps } : {}),
      ...(second.attached ? { attached: second.attached } : {}),
      words: `${first.words} ${second.words}`,
      steps: [...first.steps, ...(cancel ? [{ ...cancel, apart: true as const }] : []), ...after],
      again: (now) => first.again(now) ?? second.again(now),
    },
  };
}
