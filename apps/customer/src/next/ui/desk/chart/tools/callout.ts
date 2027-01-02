import { plotInk as ink, thin } from '../../look/chart.ts';
import { fromLine, inside, type P } from './geometry.ts';
import { tool } from './tool.ts';

const ROW = 15;
/** All of the words, in rows of about thirty letters. A longer word stands alone. */
function rows(words: string): string[] {
  const all: string[] = [];
  for (const word of words.split(/\s+/)) {
    const last = all.at(-1);
    if (last !== undefined && last.length + word.length < 30) all[all.length - 1] = `${last} ${word}`;
    else all.push(word);
  }
  return all;
}
const plate = (words: string | undefined): readonly [all: string[], wide: number, high: number] => {
  const all = rows(words || 'Text');
  return [all, Math.max(...all.map((x) => x.length)) * 7 + 16, all.length * ROW + 8];
};
/** Words that stand aside and point at a candle. */
export const callout = tool({
  shape: 'callout',
  name: 'Callout',
  spots: 2,
  icon: 'M8 4h13v10H13l-8 6 4-6H8z',
  group: 'Areas',
  of: 'text',
  asks: true,
  worded: true,
  // The words are one of its ends, wherever they are taken: the other goes on pointing at its candle.
  end: (i, px, py, c, near, d) => {
    const [x, y] = c[i] as P;
    if (!i) return Math.hypot(px - x, py - y) < near + 2;
    const [, wide, high] = plate(d.words);
    return inside(px, py, [x - wide / 2, y - high / 2], [x + wide / 2, y + high / 2], 0);
  },
  body: (px, py, [a, b], near) => fromLine(px, py, a as P, b as P) < near,
  // By as much as the hand went, or they would jump under it.
  moves: (d, grip, from, to, snap) => {
    const [a, b] = d.at;
    return grip === 1 && a && b ? { ...d, at: [a, { t: b.t + to.t - from.t, p: snap(b.p + to.p - from.p) }] } : undefined;
  },
  // None on the words: they are read while they are moved.
  knobs: ([a]) => [a!],
  draw: ({ c, color, stroke, say, width }, d, at) => {
    const [a, b] = at as [P, P],
      [all, , high] = plate(d.words),
      wide = Math.max(...all.map(width)) + 18;
    stroke(a[0], a[1], b[0], b[1], thin(color, 0.7));
    c.fillStyle = color;
    c.beginPath();
    c.arc(a[0], a[1], 2.5, 0, 7);
    c.fill();
    c.fillStyle = ink.lifted;
    c.strokeStyle = thin(color, 0.5);
    c.beginPath();
    c.roundRect(b[0] - wide / 2, b[1] - high / 2, wide, high, 4);
    c.fill();
    c.stroke();
    all.forEach((row, i) => say(row, b[0], b[1] + (i - (all.length - 1) / 2) * ROW + 0.5, color, 'center'));
  },
});
