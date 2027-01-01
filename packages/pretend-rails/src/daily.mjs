/** A partner that knows a number only for a day, for the rehearsal. The same number on the next day is another payment there, and is paid again. So
 * each one lies in its book with its day, and comes back out without it. */
import { dateOf, dayOf } from './rupiah.mjs';

const named = (ref, day) => `${ref}-${dateOf(day)}`;
const plain = (said) =>
  JSON.parse(JSON.stringify(said), (key, value) =>
    ['ref', 'receipt', 'of'].includes(key) && typeof value === 'string' ? value.replace(/-\d{4}-\d\d-\d\d$/, '') : value,
  );

/** `ask` is the partner that takes a number once, for ever. */
export function onlyForADay(ask, clock) {
  const today = () => dayOf(clock());
  /** What a refund belongs to can be a week old. */
  const paidOn = (ref) =>
    [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => today() - n).find((day) => ask({ op: 'lookup', ref: named(ref, day) })?.state === 'arrived');
  return ({ day, ...q }) => {
    // Of its statement the day is the question itself.
    if (typeof q.ref !== 'string') return plain(ask(day === undefined ? q : { ...q, day }));
    if (typeof q.of === 'string') q.of = named(q.of, paidOn(q.of) ?? today());
    // It looks on the day it is told, and on the one after that: a request may have crossed midnight on its way.
    const since = typeof day === 'string' ? Date.parse(day + 'T00:00:00Z') / 86_400_000 : today();
    let said = ask({ ...q, ref: named(q.ref, since) });
    if (since < today() && said?.state === 'missing') said = ask({ ...q, ref: named(q.ref, since + 1) });
    return said && plain(said.numbers ? { ...said, numbers: 'day' } : said);
  };
}
