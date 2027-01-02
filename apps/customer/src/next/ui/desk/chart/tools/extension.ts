import { thin } from '../../look/chart.ts';
import type { Spot } from '../drawings.ts';
import { fromLine, within, type P } from './geometry.ts';
import { tool } from './tool.ts';

/** Where the move from the second to the third spot would end if it went as far as the first one did. */
const EXTENDS: readonly number[] = [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618];
const ends = ([a, b, c]: readonly Spot[], share: number): number => (c?.p ?? 0) + ((b?.p ?? 0) - (a?.p ?? 0)) * share;
/** From where to where its levels run. */
const reach = (c: readonly P[]): readonly [number, number] => {
  const from = Math.min((c[1] as P)[0], (c[2] as P)[0]);
  return [from, Math.max(...c.map(([x]) => x), from + 90)];
};
export const extension = tool({
  shape: 'extension',
  name: 'Fib extension',
  short: 'Fib ext.',
  spots: 3,
  icon: 'M3 21l5-9 4 5M12 17h9M12 11h9M12 4h9',
  group: 'Areas',
  of: 'line',
  lined: true,
  body: (px, py, c, near, d, s) => {
    const [a, b, e] = c as [P, P, P | undefined];
    if (fromLine(px, py, a, b) < near) return true;
    if (!e) return false;
    return (
      fromLine(px, py, b, e) < near || (within(px, ...reach(c), near) && EXTENDS.some((l) => Math.abs(py - s.y(ends(d.at, l))) < near))
    );
  },
  draw: ({ color, stroke, rungs }, d, c) => {
    const [a, b, e] = c as [P, P, P | undefined];
    stroke(a[0], a[1], b[0], b[1], thin(color, 0.5), [3, 4]);
    if (!e) return;
    stroke(b[0], b[1], e[0], e[1], thin(color, 0.5), [3, 4]);
    rungs(EXTENDS, [0, 1, 1.618, 0.618, 1.272, 2, 2.618, 0.382], (l) => ends(d.at, l), ...reach(c));
  },
});
