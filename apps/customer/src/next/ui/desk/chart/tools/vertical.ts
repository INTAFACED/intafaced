import type { Spot } from '../drawings.ts';
import { fullTime } from '../scale.ts';
import { DAY, lasts } from '../steps.ts';
import { tool } from './tool.ts';

const placed = (a: Spot): readonly Spot[] => [a, { t: a.t, p: a.p * 1.01 }];
export const vertical = tool({
  shape: 'vertical',
  name: 'Vertical line',
  short: 'Vertical',
  spots: 1,
  icon: 'M12 2v20M12 9h.01',
  group: 'Lines',
  key: 'V',
  of: 'line',
  lined: true,
  worded: true,
  timed: true,
  placed,
  points: (d, s) => d.at.slice(0, 1).map((a) => [s.x(a.t), (s.top + s.bottom) / 2]),
  body: (px, _, [a], near) => Math.abs(px - a![0]) < near,
  moves: (d, grip, from, to) => {
    const a = d.at[0];
    return a && { ...d, at: placed({ t: grip === 'body' ? a.t + to.t - from.t : to.t, p: a.p }) };
  },
  draw: (w, d, [a], s) => {
    const x = Math.round(a![0]) + 0.5,
      when = fullTime(d.at[0]!.t, lasts(w.iv) >= DAY, Date.now()),
      text = d.words ? `${d.words}  ${when}` : when,
      wide = w.width(text);
    w.stroke(x, s.top, x, s.bottom);
    if (x > s.left && x < s.right) w.tell(text, x + 6 + wide > s.right ? x - 6 - wide : x + 6, s.bottom - 12);
  },
});
