/** What the list of payments of one network holds, also where a newer reading of it lacks some. */
import type { Passage } from './lists';

/** Two readings of one network's list as one. What is the same in both stays the newer one's. */
function joined(now: Passage, was: Passage): Passage {
  const from = now.from!;
  const newest = was.rows.reduce((last, { at }) => Math.max(last, at), -Infinity);
  // more moved in between than a list holds, so nobody knows what stood in neither
  if (from > was.from! && from > newest) return now;
  const count = (rows: Passage['rows']) => {
    const many = new Map<string, number>();
    for (const { hash } of rows) many.set(hash, (many.get(hash) ?? 0) + 1);
    return many;
  };
  const [has, had] = [count(now.rows), count(was.rows)];
  // a transaction that moved three coins can come back with one of them: then all of it stands as it was told whole
  const back = new Set([...had].flatMap(([hash, many]) => (many > (has.get(hash) ?? 0) ? [hash] : [])));
  const paid = new Set(now.costs.map((one) => one.hash));
  const costs = was.costs.filter(({ hash }) => !has.has(hash) && !paid.has(hash));
  if (back.size === 0 && costs.length === 0 && from <= was.from!) return now;
  return {
    ...now,
    from: Math.min(from, was.from!),
    rows:
      back.size === 0
        ? now.rows
        : [...now.rows.filter(({ hash }) => !back.has(hash)), ...was.rows.filter(({ hash }) => back.has(hash))].sort((a, b) => b.at - a.at),
    costs: [...now.costs, ...costs],
  };
}
/**
 * The one place that says what a network's list of payments holds. A node is many machines, and one that is behind can leave out a payment that another one
 * told of: without it what lay there before came out $5 too low, and stood there as known (#19776). A payment doesn't unhappen, so what was told once stays,
 * also when ten pages are full and the oldest falls off. Remembers for one person at a time, and only while the page is open.
 */
export function createTold(): (whose: string, now: Passage) => Passage {
  let last: { readonly whose: string; readonly said: Passage; readonly is: Passage } | null = null;
  return (whose, now) => {
    if (last?.whose !== whose) last = null;
    if (last?.said === now) return last.is;
    // nobody reads this network now, which says nothing of what was told before
    if (now.from === null) return now;
    last = { whose, said: now, is: last ? joined(now, last.is) : now };
    return last.is;
  };
}
