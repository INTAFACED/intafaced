import fc from 'fast-check';
import { expect, it } from 'vitest';
import { CLOCK_PX, LAST_PX, RANK, TAG_PITCH_PX, TAG_PX, packTags, type Level, type Rank } from './tag-rows';

const RANKS = Object.values(RANK).filter((rank): rank is Rank => rank !== RANK.held);
const TOP = 44;
const BOTTOM = 400;
const levelsIn = fc
  .array(fc.record({ y: fc.integer({ min: TOP, max: BOTTOM }), rank: fc.constantFrom(...RANKS) }), { maxLength: 40 })
  .map((all) => all.map(({ y, rank }, n): Level => ({ id: String(n), y, rank, like: String(rank) })));
const lastIn = fc.option(fc.record({ y: fc.integer({ min: TOP, max: BOTTOM }), clock: fc.boolean() }), { nil: null });

// Catches: two order tags painted on each other, a tag over the last price or its clock, or an order that no tag and no count speaks for; every one of those is a valid list of numbers.
it('any set of prices is packed without two tags meeting, clear of the last price, and no price is lost', () => {
  fc.assert(
    fc.property(levelsIn, lastIn, (levels, last) => {
      const { rows, rest } = packTags(levels, { top: TOP, bottom: BOTTOM, last });
      for (const [n, row] of rows.entries()) {
        if (n > 0) expect(row.y - rows[n - 1]!.y).toBeGreaterThanOrEqual(TAG_PX);
        if (last) {
          const above = row.y + TAG_PX / 2 <= last.y - (LAST_PX - 1) / 2;
          const below = row.y - TAG_PX / 2 >= last.y + (LAST_PX - 1) / 2 + (last.clock ? CLOCK_PX : 0);
          expect(above || below).toBe(true);
        }
      }
      const said = [...rows.flatMap((row) => row.levels), ...rest].map((level) => level.id).sort();
      expect(said).toEqual(levels.map((level) => level.id).sort());
    }),
  );
});

// Catches: leaders that cross, so a tag reads as another order's price; each tag alone still stands near its own line.
it('tags keep the order of their prices from top to bottom, so no two leaders cross', () => {
  fc.assert(
    fc.property(levelsIn, lastIn, (levels, last) => {
      const { rows } = packTags(levels, { top: TOP, bottom: BOTTOM, last });
      for (let n = 1; n < rows.length; n += 1) {
        const lowest = Math.max(...rows[n - 1]!.levels.map((level) => level.y));
        const highest = Math.min(...rows[n]!.levels.map((level) => level.y));
        expect(lowest).toBeLessThanOrEqual(highest);
      }
    }),
  );
});

// Catches: tags that jump between one and several rows on every tick while a price wavers by a pixel; each picture of the two is right on its own.
it('a set of tags drawn once stays as it is while its prices move by less than a tag', () => {
  const at = (shift: number): Level[] =>
    Array.from({ length: 6 }, (_, n) => ({ id: String(n), y: 200 + n * 9 + shift, rank: RANK.order, like: 'buy' }));
  const column = { top: TOP, bottom: BOTTOM, last: { y: 180, clock: true } };
  const partsAt = (shift: number, shown: ReadonlySet<string>) =>
    packTags(at(shift), column, shown).rows.map((row) => row.levels.map((level) => level.id).join('+'));
  const first = partsAt(0, new Set());
  for (const shift of [1, -1, 3, -3, 5, 0]) expect(partsAt(shift, new Set(first))).toEqual(first);
  expect(TAG_PITCH_PX).toBe(24);
});
