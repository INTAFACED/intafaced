/**
 * How a drawing looks: the pen that every tool (`tools/`) draws with. Quiet when it only stands there, with its ends to grab when it is picked. A chart asks for this once it has something drawn on it
 * (`stage.ts`); the colours and the words, which every chart knows, lie in `shape-ink.ts`.
 */
import type { Dec, Time } from '../../../plug.ts';
import { face, plotInk as ink, thin } from '../look/chart.ts';
import { type Drawing, type Paper, onPaper, toolFor } from './drawings.ts';
import type { Profile } from './profile.ts';
import { type Word, drawWord, shapeInk } from './shape-ink.ts';
import type { Interval } from './steps.ts';
import { LINE, type Pen } from './tools/tool.ts';

interface Tell {
  /** Drawn later, over the lines of the prices. Without it they are drawn at once. */
  clear?: Word[];
  /** Above this stand the figures of the candle. */
  head: number;
  words(p: number): string;
  exact(p: number): Dec;
  iv: Interval;
  picked: boolean;
  /** How large its ends are then. */
  knob: number;
  /** How many candles lie between two moments. */
  places(a: Time, b: Time): number;
  /** "5m candles" */
  source(p: Profile): string;
}
const DASHES: Record<string, readonly number[]> = { dash: [7, 5], dot: [2, 4] };
export function drawShape(c: CanvasRenderingContext2D, d: Drawing, s: Paper, t: Tell): void {
  const tool = toolFor(d);
  if (tool.near && !tool.near(d, s, s.left, s.top, s.right, s.bottom)) return;
  const p = onPaper(d, s);
  if (!p.length) return;
  const color = shapeInk(d),
    dashes = (d.dash && DASHES[d.dash]) ?? [];
  const stroke = (x1: number, y1: number, x2: number, y2: number, ink = color, dash: readonly number[] = dashes) => {
    c.setLineDash(dash as number[]);
    c.strokeStyle = ink;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    c.setLineDash([]);
  };
  const path = (through: readonly (readonly [number, number])[]) => {
    c.strokeStyle = color;
    c.lineJoin = 'round';
    c.setLineDash(dashes as number[]);
    c.beginPath();
    for (const [i, [x, y]] of through.entries())
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    c.stroke();
    c.setLineDash([]);
    c.lineJoin = 'miter';
  };
  const say = (text: string, x: number, y: number, ink = color, align: CanvasTextAlign = 'left', weight = 500) => {
    c.font = face(weight);
    c.textAlign = align;
    c.fillStyle = ink;
    c.fillText(text, x, y);
  };
  const flag = (text: string, x: number, y: number, color: string) => {
    c.font = face(560);
    const w = c.measureText(text).width + 14,
      at = Math.max(4 + w / 2, Math.min(s.right - w / 2 - 4, x));
    c.fillStyle = ink.lifted;
    c.beginPath();
    c.roundRect(at - w / 2, y - 10, w, 20, 4);
    c.fill();
    say(text, at, y + 0.5, color, 'center', 560);
  };
  const tell = (text: string, x: number, y: number, ink = thin(color, 0.95)) => {
    c.font = face(450);
    const w = { text, x, y, wide: c.measureText(text).width, ink };
    if (t.clear) t.clear.push(w);
    else drawWord(c, w);
  };
  const rungs = (shares: readonly number[], order: readonly number[], price: (share: number) => number, x0: number, x1: number) => {
    shares.forEach((l, i) => {
      const y = Math.round(s.y(price(l))) + 0.5,
        next = shares[i + 1];
      if (next !== undefined && next <= 1) {
        c.fillStyle = thin(color, i % 2 ? 0.03 : 0.06);
        c.fillRect(x0, y, x1 - x0, s.y(price(next)) - y);
      }
      stroke(x0, y, x1, y, thin(color, l === 0.5 || l === 0.618 ? 0.9 : 0.5));
    });
    // The ends first, then the middle: in a flat one the levels between them stay lines without a name.
    c.font = face(450);
    const taken: number[] = [];
    for (const l of order) {
      const v = price(l),
        y = Math.round(s.y(v)) + 0.5;
      if (v <= 0 || y < t.head || taken.some((o) => Math.abs(o - y) < LINE)) continue;
      taken.push(y);
      const text = `${l}  ${t.words(v)}`,
        x = x0 - 6 - c.measureText(text).width;
      // Without room on the left it stands inside.
      tell(text, x < s.left + 4 ? Math.max(x0, s.left) + 6 : x, y);
    }
  };
  c.lineWidth = (t.picked ? 1.6 : 1.25) + (d.wide ?? 1) - 1;
  const pen: Pen = {
    c,
    color,
    picked: t.picked,
    stroke,
    path,
    dashes,
    say,
    flag,
    tell,
    rungs,
    width: (text) => {
      c.font = face(450);
      return c.measureText(text).width;
    },
    head: t.head,
    words: t.words,
    exact: t.exact,
    iv: t.iv,
    places: t.places,
    source: t.source,
  };
  tool.draw(pen, d, p, s);
  c.lineWidth = 1;
  if (!t.picked) return;
  for (const [x, y] of tool.knobs?.(p, s) ?? p) {
    c.beginPath();
    c.arc(x, y, t.knob, 0, 7);
    c.fillStyle = ink.lifted;
    c.fill();
    c.strokeStyle = tool.plan ? ink.last : color;
    c.stroke();
  }
}
