import { tool } from './tool.ts';

export const level = tool({
  shape: 'level',
  name: 'Level',
  spots: 1,
  icon: 'M3 12h18M8 12h.01',
  group: 'Lines',
  key: 'H',
  lined: true,
  worded: true,
  end: false,
  body: (_, py, [a], near) => Math.abs(py - a![1]) < near,
  draw: (w, d, [a], s) => {
    const y = Math.round(a![1]) + 0.5,
      at = w.words(d.at[0]!.p);
    w.stroke(12, y, s.right, y);
    w.say(d.words ? `${d.words}  ${at}` : at, s.right - 8, y - 8, w.color, 'right');
  },
  // It runs through the whole chart, so its knob stands where a hand finds it.
  knobs: ([a], s) => [[s.right / 2, a![1]]],
});
