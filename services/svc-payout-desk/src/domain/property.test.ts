import { formatAmount } from '@intafaced/money-math';
import { expect, it } from 'vitest';
import { dice, write } from '../../test/support/lists.js';
import { readList } from './list.js';

/**
 * Whoever writes a list, wherever and with whatever: it is refused, or everybody in it gets exactly their amount at exactly their address.
 * `LISTS` random ones from `SEED`.
 */
const LISTS = Number(process.env.LISTS ?? 200_000);
const SEED = Number(process.env.SEED ?? 1);

/** What would be paid, or null when the list is refused, as a whole or for one line. */
function paid(csv: string): string[] | null {
  try {
    const lines = readList({ csv });
    return lines.every((l) => l.address !== null && l.amount !== null) ? lines.map((l) => `${l.address} ${formatAmount(l.amount!)}`) : null;
  } catch {
    return null;
  }
}

it(`${LISTS} random lists, seed ${SEED}: refused, or exactly that amount for exactly that address`, () => {
  const d = dice(SEED);
  const wrong: string[] = [];
  const refused: string[] = [];
  let [taken, ordinary] = [0, 0];
  for (let i = 0; i < LISTS; i++) {
    const list = write(d);
    const read = paid(list.csv);
    if (read !== null) taken++;
    if (read !== null && (!list.headed || read.join() !== list.should.join()))
      wrong.push(`${JSON.stringify(list.csv)}\n  read   ${read.join(' | ')}\n  should ${list.should.join(' | ')}`);
    if (list.ordinary) ordinary++;
    if (list.ordinary && read === null) refused.push(JSON.stringify(list.csv));
  }
  expect(wrong.slice(0, 5), `${wrong.length} of ${LISTS} lists are read wrong`).toEqual([]);
  expect(refused.slice(0, 5), `${refused.length} ordinary lists are refused`).toEqual([]);
  // Otherwise it would prove nothing: refusing everything is right as well.
  expect(ordinary).toBeGreaterThan(LISTS / 50);
  expect(taken).toBeGreaterThan(LISTS / 10);
});
