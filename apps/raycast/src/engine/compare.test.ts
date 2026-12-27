import { expect, it } from 'vitest';
import type { WorstDayMove } from '../../../customer/src/next/base/worst-day';
import { KINDS, random } from '../../../customer/src/next/night/storm.testkit';
import { symbolOf } from './account';
import { compareOf } from './compare';
import { tell } from './tell';

const RUN = ['run by another account'];
/** The last is a market that is too new to have a worst day. */
const DAYS: readonly WorstDayMove[] = [
  { down: '0.08', up: '0.42' },
  { down: '0.31', up: '0.09' },
  { down: '0.17', up: '0.2' },
  { down: '0.6', up: '1.4' },
  { down: null, up: null },
];

// Catches: an answer that sounds final although a worst day that comes later changes it.
it('an answer is the final one, or says that trades are missing', () => {
  const wrong: unknown[] = [];
  const seen = { final: 0, early: 0, open: 0 };
  for (let i = 0; i < 120; i += 1) {
    const x = random(KINDS[i % KINDS.length]!);
    if (i % 3 > 0) x.stops = [];
    x.closes = [];
    const reading = x.reading();
    const compare = compareOf(reading, RUN);
    if (compare.coins.length < 2) continue;
    const all = new Map(compare.coins.map((coin, n) => [coin, DAYS[(i * 7 + n * 3) % (i % 5 === 0 ? 5 : 4)]!]));
    const final = tell(reading, RUN, Object.fromEntries([...all].map(([coin, move]) => [symbolOf(coin), move]))).safe;
    const have = new Map<string, WorstDayMove>();
    const asked = new Set<string>();
    const check = (some: ReadonlyMap<string, WorstDayMove>) => {
      const { told, sofar } = compare.answer(some);
      if (sofar === null) {
        if (JSON.stringify(told.safe) !== JSON.stringify(final)) wrong.push({ i, have: [...some], said: told.safe, final });
        seen[some.size < all.size ? 'early' : 'final'] += 1;
        return;
      }
      if (sofar.here !== some.size || sofar.of !== all.size || compare.next(some, new Set()) === null) wrong.push({ i, sofar });
      // A figure that nobody read is never said: a trade without its worst day is told with the flat 10%.
      const named = compare.coins.find((coin) => [coin, symbolOf(coin)].includes(told.safe.market ?? ''));
      if (/worst (?:drop|rise|day)/.test(told.safe.why) && !some.has(named ?? '')) wrong.push({ i, said: told.safe.why });
      seen.open += 1;
    };
    // The way a look goes, and any others that were kept from before.
    for (let next: string | null = ''; next !== null; next = compare.next(have, asked)) {
      if (next !== '') {
        asked.add(next);
        have.set(next, all.get(next)!);
      }
      check(have);
    }
    for (let some = 1; some < 2 ** all.size - 1; some += Math.ceil(2 ** all.size / 8))
      check(new Map([...all].filter((_, n) => (some >> n) % 2 === 1)));
  }
  console.log('compared', JSON.stringify(seen));
  expect(wrong).toEqual([]);
  // `early`: final although a history is missing.
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5);
});
