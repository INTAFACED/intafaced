import { expect, test } from 'vitest';
import { freeSpot, spaced } from './apart.ts';

// Catches: "Stop 58,480" lying on "Now 0.19593" in a trade opened in the list just after it was made.
test('a name takes the first place where it touches no other one, and none when it touches one everywhere', () => {
  const now = { from: 190, to: 300, top: 40 },
    above = { from: 200, to: 310, top: 34 },
    under = { from: 200, to: 310, top: 54 };
  expect(freeSpot([above, under], [now])).toBe(under);
  expect(freeSpot([above, under], [])).toBe(above);
  expect(freeSpot([above, under], [now, { from: 0, to: 201, top: 60 }])).toBeNull();
  // Side by side is no touching.
  expect(freeSpot([above], [{ from: 90, to: 200, top: 34 }])).toBe(above);
});

// Catches: "02:25" lying on "02:15" under the desk's hour in a narrow box.
test('the hours under a chart keep their room to each other and to the one that is always said', () => {
  const at = (...xs: number[]) => xs.map((x) => ({ x }));
  expect(spaced(at(30, 80, 130, 180), [200], 42)).toEqual(at(30, 80, 130));
  expect(spaced(at(20, 50, 80, 110), [130], 42)).toEqual(at(20, 80));
});
// Measuring main (#19440): this line only makes CI pick the app, and goes again.
