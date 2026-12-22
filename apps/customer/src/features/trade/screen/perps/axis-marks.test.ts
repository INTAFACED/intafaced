import { expect, it } from 'vitest';
import { axisMarks } from './axis-marks';

const ROOM = { height: 140, clearTop: 0, labelHeight: 18 };

// Catches: an order's price label drawn over the last price on a small chart, or pushed away from its own price; the chart library would shift it without an error.
it('a line keeps its price label only at its own height, clear of the last price and of the labels before it', () => {
  const [last, countdown] = [70, 88];
  expect(axisMarks([75, 30, 40, 48, 110], ROOM, [last, countdown])).toEqual(['line', 'labelled', 'line', 'labelled', 'labelled']);
});

// Catches: a stop beyond the view drawn along the edge of a small chart, as if it stood at a price it does not.
it('a line beyond the view, or with no place on it, is left out, and one at the edge keeps its line alone', () => {
  expect(axisMarks([-1, 141, null, Number.NaN, 4, 136], ROOM, [])).toEqual([
    'out of view',
    'out of view',
    'out of view',
    'out of view',
    'line',
    'line',
  ]);
});
