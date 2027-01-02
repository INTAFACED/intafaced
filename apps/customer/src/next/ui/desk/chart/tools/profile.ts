import { thin } from '../../look/chart.ts';
import { counts } from '../counted.ts';
import { fromLine, type P } from './geometry.ts';
import { LINE, tool } from './tool.ts';

export const profile = tool({
  shape: 'profile',
  name: 'Volume profile',
  short: 'Profile',
  spots: 2,
  icon: 'M4 3v18M4 6h6M4 10h15M4 14h10M4 18h4',
  group: 'Measure',
  timed: true,
  on: 'border',
  // A time and no price: its ends stand on the price at which most was traded.
  points: (d, s) => {
    const its = s.profile(d);
    return d.at.map((a) => [s.edge(a.t), s.y((its && counts()?.pricesOf(its).poc) ?? a.p)]);
  },
  body: (px, py, c, near, d, s) => {
    const [a, b] = c as [P, P],
      its = s.profile(d),
      [y0, y1] = its ? [s.y(its.low + its.size * its.rows.length), s.y(its.low)] : [a[1], a[1]];
    return (
      fromLine(px, py, a, b) < near || ((Math.abs(px - a[0]) < near || Math.abs(px - b[0]) < near) && py > y0 - near && py < y1 + near)
    );
  },
  draw: (w, d, at, s) => {
    const [a, b] = at as [P, P],
      { c, color, stroke } = w,
      [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])],
      its = s.profile(d),
      can = counts();
    if (!its || !can) {
      if (x1 > x0) w.say('No candles here', x0, a[1] - 8);
      return stroke(x0, a[1], x1, a[1], thin(color, 0.5), [3, 4]);
    }
    const top = s.y(its.low + its.size * its.rows.length),
      foot = s.y(its.low),
      { poc, high, low } = can.pricesOf(its);
    for (const x of [x0, x1]) stroke(Math.round(x) + 0.5, top, Math.round(x) + 0.5, foot, thin(color, w.picked ? 0.6 : 0.25));
    can.drawProfile(c, its, { y: s.y, x: x0, wide: (x1 - x0) * 0.7, line: [x0, x1], color });
    const taken: number[] = [];
    for (const [name, v] of [
      ['POC', poc],
      ['VAH', high],
      ['VAL', low],
    ] as const) {
      const y = s.y(v);
      if (y < w.head || taken.some((o) => Math.abs(o - y) < LINE)) continue;
      taken.push(y);
      const text = `${name} ${w.words(v)}`,
        wide = w.width(text);
      // Without room on the right it stands inside.
      w.tell(text, x1 + 6 + wide > s.right ? Math.min(x1, s.right) - 6 - wide : x1 + 6, y);
    }
    w.say(w.source(its), Math.max(x0, s.left + 4), Math.min(foot + 10, s.bottom - 6), thin(color, 0.7), 'left', 450);
  },
});
