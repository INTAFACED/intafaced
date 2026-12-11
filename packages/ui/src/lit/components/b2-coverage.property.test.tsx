/**
 * Coverage draws each captured range of a time window where it falls, and the gaps between them stay gaps: for
 * any set of ranges that don't touch, given in any order, with any widths (a capture of one instant included):
 * - each range is drawn inside the window and visible, and its drawing covers the whole range it stands for;
 * - a range's drawing, grown to a sliver or not, ends before the next range's drawing starts, so some of every real gap
 *   is left empty: a sliver never paints over a gap.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Coverage } from './b2-charts.js';

const FROM = Date.parse('2026-01-01T00:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(FROM + ms).toISOString();
/** Where a time falls in the window, in percent, as the drawing places it. */
const percent = (ms: number) => (ms / DAY_MS) * 100;
const EPS = 1e-9;

/** Each drawn range, in the order the ranges were given. */
function drawn(out: string) {
  return [...out.matchAll(/inset-inline-start:([^%;]+)%;inline-size:([^%;"]+)%/g)].map((m) => ({
    start: Number(m[1]),
    end: Number(m[1]) + Number(m[2]),
    size: Number(m[2]),
  }));
}

/** Ranges in time order, ms from the window's start: widths from one instant up, gaps from one millisecond up. */
const ranges = fc
  .record({
    lead: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: DAY_MS / 4 })),
    steps: fc.array(
      fc.record({
        width: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 60_000 }), fc.integer({ min: 1, max: DAY_MS / 8 })),
        gap: fc.oneof(
          fc.integer({ min: 1, max: 1_000 }),
          fc.integer({ min: 1, max: 10 * 60_000 }),
          fc.integer({ min: 1, max: DAY_MS / 8 }),
        ),
      }),
      { minLength: 1, maxLength: 6 },
    ),
    atEnd: fc.boolean(),
  })
  .map(({ lead, steps, atEnd }) => {
    const out: { from: number; to: number }[] = [];
    let at = lead;
    for (const { width, gap } of steps) {
      if (out.length > 0) at += gap;
      out.push({ from: at, to: at + width });
      at += width;
    }
    // The last range may end exactly at the window's end.
    const shift = atEnd ? DAY_MS - at : 0;
    return out.map((r) => ({ from: r.from + shift, to: r.to + shift }));
  })
  .filter((rs) => rs[0]!.from >= 0 && rs[rs.length - 1]!.to <= DAY_MS);

describe('Coverage (property)', () => {
  // Catches: a minimum-width or rounding change to Coverage that lets a short range's bar paint over the real gap
  // beside it (the coverage bar then shows data where there is none); the example cases pin a few fixed layouts
  // and miss the close-range orders a property generates.
  it('draws every range where it falls, visible, and leaves part of every gap empty, in any order', () => {
    fc.assert(
      fc.property(
        ranges.chain((rs) =>
          fc.tuple(fc.constant(rs), fc.shuffledSubarray([...rs.keys()], { minLength: rs.length, maxLength: rs.length })),
        ),
        ([rs, order]) => {
          const out = renderToStaticMarkup(
            <Coverage
              label="ticks"
              from={iso(0)}
              to={iso(DAY_MS)}
              ranges={order.map((i) => ({ from: iso(rs[i]!.from), to: iso(rs[i]!.to) }))}
            />,
          );
          const given = drawn(out);
          expect(given).toHaveLength(rs.length);
          // Back into time order.
          const byTime = rs.map((_, i) => given[order.indexOf(i)]!);
          rs.forEach((range, i) => {
            const d = byTime[i]!;
            expect(d.size).toBeGreaterThan(0);
            expect(d.start).toBeGreaterThanOrEqual(-EPS);
            expect(d.end).toBeLessThanOrEqual(100 + EPS);
            expect(d.start).toBeLessThanOrEqual(percent(range.from) + EPS);
            expect(d.end).toBeGreaterThanOrEqual(percent(range.to) - EPS);
            const next = byTime[i + 1];
            if (next) expect(d.end).toBeLessThan(next.start);
          });
        },
      ),
      { numRuns: 300, includeErrorInReport: true },
    );
  });
});
