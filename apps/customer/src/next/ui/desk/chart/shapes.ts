/** How a drawing looks. Quiet when it only stands there, with its ends to grab when it is picked. */
import { cmp, div, sub } from '../../../base/dec.ts';
import { percent } from '../../../base/format.ts';
import type { Dec, Time } from '../../../plug.ts';
import { face, plotInk as ink, thin } from '../look/chart.ts';
import { drawAnchored, isAnchor } from './anchors.ts';
import { type Drawing, LEVELS, type Paper, type Spot, apart, beyond, kindOf, onPaper } from './drawings.ts';
import { type Profile, drawProfile, pricesOf } from './profile.ts';
import { type Interval, lasts } from './steps.ts';
import { strokeIn } from './stroke.ts';
import { drawTool } from './tools.ts';

/** Words of a drawing that stand clear of everything that crosses them: `x` is their left end, `y` their middle. */
export interface Word {
  text: string;
  x: number;
  y: number;
  wide: number;
  ink: string;
}
/** How close two of them may stand, and how far under the figures at the top of the chart. */
const LINE = 13;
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
const inks: Record<string, string> = { sand: ink.sand, sky: ink.sky, lilac: ink.lilac, sea: ink.sea, rose: ink.rose, pale: ink.pale };
const DASHES: Record<string, readonly number[]> = { dash: [7, 5], dot: [2, 4] };
export const shapeInk = (d: Drawing): string => inks[d.ink ?? (isAnchor(d) ? 'lilac' : 'pale')] ?? ink.pale;
/** "+1.24%" from one exact price to another. */
const share = (a: Dec, b: Dec): string => percent(div(sub(b, a), a, 'half-up'));
export function span(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  return m >= 2880 ? `${Math.round(m / 1440)} d` : m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

export function drawWord(c: CanvasRenderingContext2D, w: Word): void {
  c.font = face(450);
  c.textAlign = 'left';
  c.fillStyle = w.ink;
  c.fillText(w.text, w.x, w.y);
}
/** What this sheet has behind the word steps back, by `much` of its strength. */
export function makeRoom(c: CanvasRenderingContext2D, w: Word, much: number): void {
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = `rgba(0,0,0,${much})`;
  c.beginPath();
  c.roundRect(w.x - 4, w.y - 7, w.wide + 8, 14, 3);
  c.fill();
  c.restore();
}
export function drawShape(c: CanvasRenderingContext2D, d: Drawing, s: Paper, t: Tell): void {
  const kind = kindOf(d);
  if (kind === 'brush' && !strokeIn(d, s, s.left, s.top, s.right, s.bottom)) return;
  const p = onPaper(d, s),
    [a, b, e] = p as [readonly [number, number], readonly [number, number], readonly [number, number]];
  if (!a) return;
  const color = shapeInk(d),
    first = d.at[0] as Spot,
    second = d.at[1] as Spot;
  const dashes = (d.dash && DASHES[d.dash]) ?? [];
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
  const added = drawTool(d, kind, p, s, {
    c,
    color,
    stroke,
    path,
    flag,
    tell,
    rungs,
    span,
    width: (text) => {
      c.font = face(450);
      return c.measureText(text).width;
    },
    words: t.words,
    exact: t.exact,
    iv: t.iv,
    places: t.places,
  });
  const anchor = isAnchor(d);
  if (anchor) drawAnchored(c, d, s, { color, picked: t.picked });
  switch (added || anchor ? null : d.shape) {
    case null:
      break;
    case 'line':
      stroke(a[0], a[1], b[0], b[1]);
      break;
    case 'ray': {
      const end = beyond(a, b, s);
      stroke(a[0], a[1], end[0], end[1]);
      break;
    }
    case 'level': {
      const y = Math.round(a[1]) + 0.5;
      stroke(12, y, s.right, y);
      say(d.words ? `${d.words}  ${t.words(first.p)}` : t.words(first.p), s.right - 8, y - 8, color, 'right');
      break;
    }
    case 'channel': {
      const off = e ? apart(p) : 0;
      if (e) {
        c.fillStyle = thin(color, 0.06);
        c.beginPath();
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
        c.lineTo(b[0], b[1] + off);
        c.lineTo(a[0], a[1] + off);
        c.fill();
        stroke(a[0], a[1] + off, b[0], b[1] + off);
        stroke(a[0], a[1] + off / 2, b[0], b[1] + off / 2, thin(color, 0.5), [4, 4]);
      }
      stroke(a[0], a[1], b[0], b[1]);
      break;
    }
    case 'box':
      c.fillStyle = thin(color, 0.07);
      c.strokeStyle = thin(color, 0.8);
      c.beginPath();
      c.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      c.fill();
      c.setLineDash(dashes as number[]);
      c.stroke();
      c.setLineDash([]);
      break;
    case 'fib': {
      const x0 = Math.min(a[0], b[0]);
      stroke(a[0], a[1], b[0], b[1], thin(color, 0.35), [3, 4]);
      rungs(
        LEVELS,
        [0, 1, 0.5, 0.618, 0.382, 0.236, 0.786, 1.618],
        (l) => second.p + (first.p - second.p) * l,
        x0,
        Math.max(a[0], b[0], x0 + 60),
      );
      break;
    }
    case 'measure': {
      const from = t.exact(first.p),
        to = t.exact(second.p),
        up = cmp(to, from) >= 0,
        ink2 = up ? ink.up : ink.down,
        mid = (a[0] + b[0]) / 2;
      c.fillStyle = thin(ink2, 0.09);
      c.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      stroke(mid, a[1], mid, b[1], thin(ink2, 0.9));
      const k = up ? 1 : -1;
      stroke(mid - 4, b[1] + 5 * k, mid, b[1], thin(ink2, 0.9));
      stroke(mid + 4, b[1] + 5 * k, mid, b[1], thin(ink2, 0.9));
      const y = Math.max(16, Math.min(s.bottom - 12, b[1] - 16 * k)),
        n = Math.abs(t.places(first.t, second.t));
      flag(
        `${share(from, to)}   ${t.words(Math.abs(second.p - first.p))}   ${n} candles   ${span(second.t - first.t || lasts(t.iv))}`,
        mid,
        y,
        ink2,
      );
      break;
    }
    case 'profile': {
      const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])],
        its = s.profile(d);
      if (!its) {
        if (x1 > x0) say('No candles here', x0, a[1] - 8);
        stroke(x0, a[1], x1, a[1], thin(color, 0.5), [3, 4]);
        break;
      }
      const top = s.y(its.low + its.size * its.rows.length),
        foot = s.y(its.low),
        at = pricesOf(its);
      for (const x of [x0, x1]) stroke(Math.round(x) + 0.5, top, Math.round(x) + 0.5, foot, thin(color, t.picked ? 0.6 : 0.25));
      drawProfile(c, its, { y: s.y, x: x0, wide: (x1 - x0) * 0.7, line: [x0, x1], color });
      c.font = face(450);
      const taken: number[] = [];
      for (const [name, v] of [
        ['POC', at.poc],
        ['VAH', at.high],
        ['VAL', at.low],
      ] as const) {
        const y = s.y(v);
        if (y < t.head || taken.some((o) => Math.abs(o - y) < LINE)) continue;
        taken.push(y);
        const text = `${name} ${t.words(v)}`,
          wide = c.measureText(text).width;
        // Without room on the right it stands inside.
        const w = { text, x: x1 + 6 + wide > s.right ? Math.min(x1, s.right) - 6 - wide : x1 + 6, y, wide, ink: thin(color, 0.95) };
        if (t.clear) t.clear.push(w);
        else drawWord(c, w);
      }
      say(t.source(its), Math.max(x0, s.left + 4), Math.min(foot + 10, s.bottom - 6), thin(color, 0.7), 'left', 450);
      break;
    }
    case 'text':
      say(d.words || 'Text', a[0], a[1] - 5, color, 'left', 560);
      break;
    default: {
      if (!b || !e) break;
      const x0 = Math.min(a[0], b[0]),
        w = Math.abs(b[0] - a[0]),
        entry = t.exact(first.p),
        stop = t.exact(second.p),
        target = t.exact((d.at[2] as Spot).p);
      const risk = sub(entry, stop),
        won = sub(target, entry),
        r = cmp(risk, '0') === 0 ? null : div(won, risk, 'half-up');
      c.fillStyle = thin(ink.rise, t.picked ? 0.13 : 0.09);
      c.fillRect(x0, Math.min(a[1], e[1]), w, Math.abs(e[1] - a[1]));
      c.fillStyle = thin(ink.fall, t.picked ? 0.17 : 0.12);
      c.fillRect(x0, Math.min(a[1], b[1]), w, Math.abs(b[1] - a[1]));
      stroke(x0, a[1], x0 + w, a[1], thin(ink.last, 0.8));
      stroke(x0, e[1], x0 + w, e[1], thin(ink.up, 0.7));
      stroke(x0, b[1], x0 + w, b[1], thin(ink.down, 0.7));
      const up = e[1] < a[1] ? -1 : 1,
        mid = x0 + w / 2;
      flag(`Take profit ${t.words(Number(target))}  ${share(entry, target)}`, mid, e[1] + 12 * up, ink.up);
      flag(`Stop ${t.words(Number(stop))}  ${share(entry, stop)}`, mid, b[1] - 12 * up, ink.down);
      if (r) flag(`${d.shape === 'long' ? 'Long' : 'Short'} ${t.words(Number(entry))}   ${Number(r).toFixed(2)}R`, mid, a[1], ink.last);
    }
  }
  c.lineWidth = 1;
  if (!t.picked) return;
  for (const [i, [x, y]] of p.entries()) {
    // A line by hand shows where it begins and ends.
    if (kind === 'brush' && i > 0 && i < p.length - 1) continue;
    c.beginPath();
    const plan = d.shape === 'long' || d.shape === 'short';
    c.arc(d.shape === 'level' ? s.right / 2 : plan && i === 2 ? (a[0] + x) / 2 : x, y, t.knob, 0, 7);
    c.fillStyle = ink.lifted;
    c.fill();
    c.strokeStyle = plan ? ink.last : color;
    c.stroke();
  }
}
