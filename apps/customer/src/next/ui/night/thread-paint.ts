/** Paints the nights: thin light threads out of one bright point, and gold where it would have rung. */
import { chartValue } from '../../../shared/chart-value';
import type { Nights } from '../../night/answer';
import { HOUR, type Dec } from '../../night/sums';
import { cash, hh } from './say';
import { clamp, dips, placeOf, type Frame, type Thread, type XY } from './thread-lines';

const GOLD = '239,194,124';

const RED = '255,96,70';
const INK = '#f7f7f7';
const QUIET = '#b6bab9';

/** White in the middle, green above, red below. */
function tint(share: number): string {
  const to = share > 0 ? [79, 221, 150] : [255, 128, 90];
  const much = clamp(Math.abs(share) * 1.7, 0, 1);
  return [218, 227, 222].map((c, i) => Math.round(c + (to[i]! - c) * much)).join(',');
}

class Brush {
  constructor(
    readonly g: CanvasRenderingContext2D,
    private readonly small: boolean,
  ) {}

  dot([x, y]: XY, r: number, fill: string): void {
    this.g.fillStyle = fill;
    this.g.beginPath();
    this.g.arc(x, y, r, 0, Math.PI * 2);
    this.g.fill();
  }
  halo([x, y]: XY, r: number, rgb: string, much: number): void {
    const fill = this.g.createRadialGradient(x, y, 0, x, y, r);
    for (const [at, w] of [[0, 1], [0.12, 0.52], [0.4, 0.16], [1, 0]] as const) fill.addColorStop(at, `rgba(${rgb},${w * much})`); // prettier-ignore
    this.g.fillStyle = fill;
    this.g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  line([x, y]: XY, [x2, y2]: XY, color: string, { width = 1, dash = [] }: { width?: number; dash?: number[] } = {}): void {
    const { g } = this;
    g.setLineDash(dash);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x2, y2);
    g.stroke();
    g.setLineDash([]);
  }
  text(words: string, [x, y]: XY, { color = '#bec2c0', bold = false, align = 'left' as CanvasTextAlign } = {}): void {
    const { g } = this;
    g.font = `${bold ? 620 : 450} ${this.small ? 11.5 : 12}px Inter, sans-serif`;
    g.fillStyle = color;
    g.textAlign = align;
    g.fillText(words, x, y, align === 'left' ? Math.max(1, g.canvas.clientWidth - x - 4) : g.canvas.clientWidth);
  }
}

export interface Scene {
  nights: Nights;
  frame: Frame;
  threads: readonly Thread[];
  chosen: Thread;
  exploring: boolean;
  later: boolean;
}

/** The light at each hour widens with the actual spread of the nights. */
export function drawThreads(g: CanvasRenderingContext2D, scene: Scene): void {
  const { frame, threads, chosen, exploring, nights } = scene;
  const brush = new Brush(g, frame.small);
  const now: XY = [frame.left, frame.y(0)];
  paintHours(brush, scene, now);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i <= nights.hours; i++) {
    const group = threads.flatMap((t) => (t.knots[i] ? [t.knots[i]![1]] : [])).sort((a, b) => a - b);
    if (!group.length) continue;
    const at = (share: number) => group[Math.floor(group.length * share)]!;
    const r = Math.max(45, at(0.85) - at(0.14));
    g.save();
    g.translate(frame.x(i), at(0.5));
    g.scale(Math.max(49, (frame.right - frame.left) / Math.max(4, nights.hours * 0.67)) / r, 1);
    brush.halo([0, 0], r * 1.45, '202,217,211', i === 0 ? 0.2 : 0.115);
    g.restore();
  }
  brush.line(now, [frame.right + 3, now[1]], '#ffffff34', { dash: [2, 5] });
  for (const t of threads) paintThread(brush, frame, t, exploring && t !== chosen ? 0.32 : 1);
  brush.halo(now, frame.small ? 72 : 144, '202,226,215', 0.44);
  brush.halo(now, 56, '218,250,241', 0.81);
  g.globalCompositeOperation = 'source-over';
  brush.line([0, now[1]], now, '#ffffffdb', { width: 1.35 });
  brush.dot(now, 3.5, 'white');
  paintLit(brush, frame, chosen, exploring);
  if (!exploring) for (const t of threads) if (t !== chosen) paintEvents(brush, frame, t, false);
  paintEvents(brush, frame, chosen, true);
  paintEnds(brush, scene);
}

function paintHours(brush: Brush, { nights, frame, later }: Scene, [, zero]: XY): void {
  const { H } = frame;
  const from = nights.nights[0]!.day;
  const stride = Math.ceil(nights.hours / (frame.small ? 4 : 10));
  for (let i = 0; i <= nights.hours; i++) {
    const edge = i === 0 || i === nights.hours;
    if (!edge && (i % stride > 0 || nights.hours - i < stride * 0.7)) continue;
    const x = frame.x(i);
    brush.line([x, H - 30], [x, H - 26], '#ffffff44');
    if (i === 0) brush.line([x, zero], [x, H - 31], '#ffffff44');
    brush.text(i === 0 && !later ? 'Now' : hh(from + HOUR * i), [x, H - 10], { color: edge ? INK : QUIET, bold: edge, align: 'center' });
  }
}
/** One of them, in the colour of how it ended. */
function paintThread(brush: Brush, frame: Frame, thread: Thread, much: number): void {
  const { g } = brush;
  const { share, line, knots } = thread;
  const color = tint(share);
  const fade = g.createLinearGradient(frame.left, 0, frame.right, 0);
  fade.addColorStop(0, 'rgba(250,255,254,.14)');
  fade.addColorStop(0.14, `rgba(${tint(0.38 * share)},.26)`);
  fade.addColorStop(0.46, `rgba(${color},.4)`);
  fade.addColorStop(1, `rgba(${color},${0.44 + 0.27 * Math.min(1, Math.abs(share))})`);
  g.strokeStyle = fade;
  g.lineWidth = 3.5;
  g.globalAlpha = 0.14 * much;
  g.stroke(line);
  g.lineWidth = 1.1;
  g.globalAlpha = much;
  g.stroke(line);
  for (const knot of knots.slice(1, -1)) {
    brush.dot(knot, 1.9, `rgba(${color},.05)`);
    brush.dot(knot, 0.82, `rgba(${color},.35)`);
  }
  brush.halo(knots.at(-1)!, 7, color, 0.36);
  brush.dot(knots.at(-1)!, 1.55, `rgb(${color})`);
  g.globalAlpha = 1;
}

/** One night in full light, with the deepest point of its deepest hour, as far as anybody can tell. */
function paintLit(brush: Brush, frame: Frame, thread: Thread, chosen: boolean): void {
  const { g } = brush;
  const events = thread.night.events;
  const colorLine = chosen
    ? '#fff'
    : events.some((e) => e.what === 'forced')
      ? '#ff9382'
      : events.some((e) => e.what === 'ring')
        ? '#ffcf89'
        : events.length
          ? '#74e1aa'
          : '#fff';
  g.strokeStyle = colorLine;
  g.lineWidth = 1.7;
  g.shadowBlur = 10;
  g.shadowColor = colorLine;
  g.stroke(thread.line);
  g.shadowBlur = 0;
  for (const knot of thread.knots.slice(1)) brush.dot(knot, 2.1, colorLine);
  if (!dips(thread)) return;
  const { hour, value } = thread.night.low;
  const color = chosen ? '#ffffffa0' : `rgba(${GOLD},.63)`;
  const [x, y] = thread.deepest;
  brush.line(thread.knots[hour]!, thread.deepest, color, { dash: [2, 4] });
  brush.line(thread.deepest, thread.knots[hour + 1]!, color, { dash: [2, 4] });
  brush.text(`about ${cash(value, true)}`, [clamp(x, 50, frame.right - 40), Math.min(y + 16, frame.H - 34)], {
    color: chosen ? '#e9ecea' : '#ffce88',
    align: 'center',
  });
}
function paintEvents(brush: Brush, frame: Frame, thread: Thread, lit: boolean) {
  for (const e of thread.night.events) {
    const at = lit ? placeOf(thread, e, frame) : thread.knots[e.hour + 1];
    if (!at) continue;
    const color = e.what === 'forced' ? RED : e.what === 'ring' ? GOLD : '116,225,170';
    if (lit) {
      brush.line(at, [at[0], frame.H - 29], `rgba(${color},.55)`, { dash: [2, 4] });
      brush.halo(at, 21, color, 0.8);
    }
    brush.dot(at, lit ? 5.3 : 3.7, `rgb(${color})`);
    brush.dot(at, lit ? 3 : 2.15, '#252525');
  }
}

const APART = 36;
/** How the best, the middle and the worst of them ended, beside where they end. */
function paintEnds(brush: Brush, { nights, frame }: Scene): void {
  const { best, middle, worst, nights: all, hours } = nights;
  const named: [Dec | null, string][] = [
    [best, 'Best'],
    [middle, 'Middle'],
    [worst, 'Worst'],
  ];
  const ends = named.flatMap(([value, name], i) => {
    if (value === null || named.findIndex(([other]) => other === value) < i) return [];
    return [{ value, name: all.length === 1 ? '' : name, y: frame.y(chartValue(value)) }];
  });
  let last = 12 - APART;
  for (const end of ends) {
    end.y = Math.max(end.y, last + APART);
    last = end.y;
  }
  for (const [i, end] of [...ends].reverse().entries()) end.y = Math.min(end.y, frame.H - 49 - i * APART);
  const x = frame.right + (frame.small ? 9 : 17);
  for (const { value, name, y } of ends) {
    const color = name === 'Middle' || value === '0' ? '#f7f8f7' : value.startsWith('-') ? '#ff9d8e' : '#86e7b3';
    brush.text(cash(value, true), [x, y - 2], { color, bold: true });
    brush.text(name === 'Worst' && !frame.small ? `Worst at ${hh(all[0]!.day + HOUR * hours)}` : name, [x, y + 13]);
  }
}
