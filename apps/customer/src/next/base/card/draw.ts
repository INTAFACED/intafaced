/** The picture itself: a small instrument in dark metal, light from the top. One bright line, one figure. */
import type { Candle, Step, Trade } from '../../plug.ts';
import { facts, span, stepTime, type CardMarket, type Level } from './facts.ts';
import { MARK, NAME } from './mark.ts';

export type Shape = 'wide' | 'tall';
export const SIZES: Record<Shape, readonly [number, number]> = { wide: [1200, 675], tall: [1080, 1350] };
/** The product's own inks: whoever asks for a picture passes them. */
export interface Inks {
  fg: string;
  text: string;
  soft: string;
  dim: string;
  up: string;
  down: string;
  rise: string;
  fall: string;
  warn: string;
}
export interface Ask {
  trade: Trade;
  market: CardMarket;
  candles: readonly Candle[];
  step: Step;
  ink: Inks;
  shape: Shape;
  dollars: boolean;
  /** A picture goes to people who can’t ask: over money that isn’t real it says so. */ note: string | null;
}

const PLACE = {
  wide: {
    m: 48,
    head: 76,
    headPx: 44,
    hero: 193,
    heroPx: 118,
    rPx: 50,
    endPx: 42,
    note: 20,
    top: 226,
    bottom: 556,
    strip: 586,
    columns: 6,
    name: 17,
    value: 25,
    row: 0,
    scale: 208,
    label: 20,
    tube: 20,
    logo: 30,
    line: 2.9,
  },
  tall: {
    m: 60,
    head: 116,
    headPx: 60,
    hero: 296,
    heroPx: 176,
    rPx: 66,
    endPx: 54,
    note: 25,
    top: 400,
    bottom: 1064,
    strip: 1110,
    columns: 3,
    name: 23,
    value: 34,
    row: 104,
    scale: 226,
    label: 23,
    tube: 24,
    logo: 40,
    line: 3.6,
  },
} as const;

const font = (weight: number, px: number) => `${weight} ${px}px Inter, system-ui, sans-serif`;
const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.length === 4 ? hex.slice(1).replace(/./g, (x) => x + x) : hex.slice(1, 7), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

function metal(g: CanvasRenderingContext2D, w: number, h: number) {
  const down = g.createLinearGradient(0, 0, 0, h);
  for (const [at, c] of [
    [0, '#24272a'],
    [0.1, '#1c1f21'],
    [0.32, '#141618'],
    [0.62, '#0d0e0f'],
    [1, '#090a0a'],
  ] as const)
    down.addColorStop(at, c);
  g.fillStyle = down;
  g.fillRect(0, 0, w, h);
  // The lamp above: wide and flat, brightest at the edge itself.
  for (const [rx, ry, a] of [
    [0.62, 0.5, 0.13],
    [0.36, 0.13, 0.2],
  ] as const) {
    g.save();
    g.translate(w / 2, 0);
    g.scale(w * rx, h * ry);
    const lamp = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    lamp.addColorStop(0, `rgba(214,232,226,${a})`);
    lamp.addColorStop(0.35, `rgba(200,222,215,${a * 0.5})`);
    lamp.addColorStop(0.7, `rgba(190,214,206,${a * 0.13})`);
    lamp.addColorStop(1, 'rgba(190,214,206,0)');
    g.fillStyle = lamp;
    g.fillRect(-1, 0, 2, 1);
    g.restore();
  }
  // Brushed: every row a hair lighter or darker, and grain so that no light shows its steps.
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < h; y++) {
    const n = next() - 0.5;
    g.fillStyle = n > 0 ? `rgba(255,255,255,${n * 0.022})` : `rgba(0,0,0,${-n * 0.09})`;
    g.fillRect(0, y, w, 1);
  }
  for (let i = 0; i < (w * h) / 260; i++) {
    g.fillStyle = next() > 0.5 ? 'rgba(255,255,255,.018)' : 'rgba(0,0,0,.07)';
    g.fillRect(next() * w, next() * h, 20 + next() * 90, 1);
  }
}
/** A line cut into metal: a dark cut and the light on its lower lip. */
function cut(g: CanvasRenderingContext2D, x: number, y: number, x2: number, lip = 0.09) {
  g.fillStyle = 'rgba(0,0,0,.62)';
  g.fillRect(x, Math.round(y) - 1, x2 - x, 1.5);
  g.fillStyle = `rgba(232,244,239,${lip})`;
  g.fillRect(x, Math.round(y) + 0.5, x2 - x, 1);
}

export function draw(canvas: HTMLCanvasElement, ask: Ask): void {
  const { trade: t, candles, step, ink, shape } = ask,
    [w, h] = SIZES[shape],
    p = PLACE[shape];
  const f = facts(t, ask.market, candles, step, ask.dollars),
    good = f.won ? ink.rise : ink.fall;
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.fontKerning = 'normal';
  const say = (
    text: string,
    x: number,
    y: number,
    px: number,
    weight: number,
    color: string,
    align: CanvasTextAlign = 'left',
    tight = 0,
  ) => {
    g.font = font(weight, px);
    g.letterSpacing = `${px * tight}px`;
    g.textAlign = align;
    g.fillStyle = color;
    g.fillText(text, x, y);
    return g.measureText(text).width;
  };
  metal(g, w, h);

  // ---------------------------------------------------------------- the words above
  let x = p.m + say(f.market, p.m, p.head, p.headPx, 640, ink.fg, 'left', -0.02) + p.headPx * 0.36;
  const a = p.headPx * 0.5,
    mid = p.head - p.headPx * 0.36,
    up = f.side === 'long';
  g.fillStyle = up ? ink.up : ink.down;
  g.beginPath();
  g.moveTo(x, mid + (up ? a : -a) * 0.55);
  g.lineTo(x + a * 1.2, mid + (up ? a : -a) * 0.55);
  g.lineTo(x + a * 0.6, mid - (up ? a : -a) * 0.55);
  g.fill();
  x += a * 1.2 + p.headPx * 0.2;
  x += say(up ? 'Long' : 'Short', x, p.head, p.headPx, 560, ink.fg, 'left', -0.02) + p.headPx * 0.5;
  if (ask.note) say(ask.note, x, p.head, p.note, 480, ink.dim);
  g.font = font(560, p.heroPx);
  g.letterSpacing = `${p.heroPx * -0.04}px`;
  // A long figure gets smaller, never cut.
  const heroPx = p.heroPx * Math.min(1, (w * (shape === 'wide' ? 0.42 : 0.62)) / g.measureText(f.percent).width);
  const heroWide = say(f.percent, p.m - heroPx * 0.045, p.hero, heroPx, 560, ink.fg, 'left', -0.04);
  const beside = p.m + heroWide + p.heroPx * 0.16;
  if (f.r) say(f.r, beside, p.hero, p.rPx, 480, ink.soft, 'left', -0.03);
  // Everybody else shows this figure times the leverage.
  say('after fees, without leverage', beside + (f.r ? 2 : 0), f.r ? p.hero - p.rPx * 1.06 : p.hero, p.note * 0.92, 450, ink.dim);
  // How it ended, and in dollars only when asked.
  const endY = shape === 'wide' ? p.hero : p.hero + p.endPx * 1.4;
  const endX = shape === 'wide' ? w - p.m : p.m,
    side = shape === 'wide' ? 'right' : 'left';
  say(f.ended, endX, endY, p.endPx, 640, ink.fg, side, -0.02);
  if (ask.dollars)
    say(f.dollars, w - p.m, shape === 'wide' ? endY - p.endPx * 1.3 : endY, p.endPx, 520, f.won ? ink.up : ink.down, 'right');
  const nameWide = (p.logo * 0.56 * 2730) / 200;
  g.save();
  g.fillStyle = alpha('#f4f5f8', 0.92);
  g.translate(w - p.m - nameWide - p.logo * 1.4, p.head - p.headPx * 0.36 - p.logo / 2);
  g.scale(p.logo / 1000, p.logo / 1000);
  g.fill(new Path2D(MARK));
  g.restore();
  g.save();
  g.fillStyle = alpha('#f4f5f8', 0.92);
  g.translate(w - p.m - nameWide, p.head - p.headPx * 0.36 - p.logo * 0.28);
  g.scale((p.logo * 0.56) / 200, (p.logo * 0.56) / 200);
  g.fill(new Path2D(NAME));
  g.restore();

  // ---------------------------------------------------------------- the scale
  const right = w - p.m - p.scale,
    left = 0,
    reach = span(t, step),
    ms = stepTime(step);
  const seen = candles.filter((c) => c.t + ms > reach.from && c.t + ms <= reach.to);
  const last = Math.max(t.closedAt, seen.at(-1) ? seen.at(-1)!.t + ms : 0);
  // Closed a moment ago: there is no after yet, and the exit stands at the edge.
  const end = Math.max(Math.min(reach.to, last), t.closedAt + (reach.to - reach.from) * 0.03);
  const X = (at: number) => left + ((at - reach.from) / (end - reach.from)) * (right - left);
  const entry = +t.entry,
    exit = +t.exit;
  const during = seen.filter((c) => c.t >= t.openedAt && c.t + ms <= t.closedAt),
    outside = seen.filter((c) => !during.includes(c));
  const core = [entry, exit, ...f.levels.map((l) => l.at), ...during.flatMap((c) => [c.h, c.l])];
  let low = Math.min(...core),
    high = Math.max(...core);
  const room = (high - low || entry * 0.001) * 0.28;
  low = Math.max(low - room, Math.min(low, ...outside.map((c) => c.l)));
  high = Math.min(high + room, Math.max(high, ...outside.map((c) => c.h)));
  const pad = (high - low || entry * 0.002) * 0.05;
  low -= pad;
  high += pad;
  const Y = (v: number) => p.top + ((high - v) / (high - low)) * (p.bottom - p.top);
  const x0 = X(t.openedAt),
    x1 = X(t.closedAt),
    y0 = Y(entry),
    y1 = Y(exit);

  // The part he was in stands in light.
  const lit = g.createLinearGradient(x0, 0, x1, 0);
  lit.addColorStop(0, 'rgba(226,242,236,.012)');
  lit.addColorStop(1, 'rgba(226,242,236,.05)');
  g.fillStyle = lit;
  g.fillRect(x0, p.top - 4, x1 - x0, p.bottom - p.top + 8);
  // The levels, engraved from his entry to the scale.
  const stop = f.levels.find((l) => l.kind === 'stop');
  cut(g, x0, y0, right, 0.3);
  if (stop) {
    const y = Math.round(Y(stop.at));
    cut(g, x0, y, right, 0.06);
    g.fillStyle = alpha(ink.warn, 0.85);
    for (let at = x0; at < right; at += 11) g.fillRect(at, y, 6, 1.5);
  }
  for (const [at, y] of [
    [x0, y0],
    [x1, y1],
  ] as const) {
    g.fillStyle = 'rgba(0,0,0,.5)';
    g.fillRect(at - 1, p.top - 4, 1, p.bottom - p.top + 8);
    g.fillStyle = 'rgba(232,244,239,.13)';
    g.fillRect(at, p.top - 4, 1, p.bottom - p.top + 8);
    void y;
  }

  // ---------------------------------------------------------------- the price
  type Dot = readonly [number, number];
  // Many candles: their closes. Few: their open, low, high and close as well, so that the line touches every price it really had.
  const few = during.length < 70,
    within =
      (t0: number, t1: number) =>
      ([at]: Dot) =>
        at > X(t0) && at < X(t1);
  const dots = (all: readonly Candle[]): Dot[] =>
    all.flatMap((c): Dot[] =>
      few
        ? [
            [X(c.t + ms * 0.04), Y(c.o)],
            [X(c.t + ms * 0.35), Y(c.c >= c.o ? c.l : c.h)],
            [X(c.t + ms * 0.68), Y(c.c >= c.o ? c.h : c.l)],
            [X(c.t + ms), Y(c.c)],
          ]
        : [[X(c.t + ms), Y(c.c)]],
    );
  const before: Dot[] = [...dots(seen.filter((c) => c.t + ms <= t.openedAt)), [x0, y0]];
  const his: Dot[] = [
    [x0, y0],
    ...dots(few ? during : seen.filter((c) => c.t + ms > t.openedAt && c.t + ms < t.closedAt)).filter(within(t.openedAt, t.closedAt)),
    [x1, y1],
  ];
  const after: Dot[] = [[x1, y1], ...dots(seen.filter((c) => (few ? c.t >= t.closedAt : c.t + ms > t.closedAt)))];
  const path = (d: readonly Dot[]) => {
    g.beginPath();
    d.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
  };
  const clip = (ax: number, ay: number, bx: number, by: number) => {
    g.beginPath();
    g.rect(ax, ay, bx - ax, by - ay);
    g.clip();
  };
  g.lineJoin = g.lineCap = 'round';
  // What came before and after is drawn on its own sheet, so that it can fade out where it leaves the picture.
  const sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = h;
  const q = sheet.getContext('2d')!,
    trace = (d: readonly Dot[]) => {
      q.beginPath();
      d.forEach(([a, b], i) => (i ? q.lineTo(a, b) : q.moveTo(a, b)));
      q.stroke();
    };
  q.lineJoin = q.lineCap = 'round';
  q.beginPath();
  q.rect(0, 0, right, h);
  q.clip();
  for (const c of outside) {
    q.fillStyle = 'rgba(210,222,218,.15)';
    q.fillRect(X(c.t + ms), Y(c.h), 1, Math.max(1, Y(c.l) - Y(c.h)));
  }
  const fade = q.createLinearGradient(0, 0, x0, 0);
  fade.addColorStop(0, alpha(ink.soft, 0));
  fade.addColorStop(0.35, alpha(ink.soft, 0.45));
  fade.addColorStop(1, alpha(ink.soft, 0.85));
  q.strokeStyle = fade;
  q.lineWidth = p.line * 0.55;
  trace(before);
  q.strokeStyle = alpha(ink.soft, 0.45);
  trace(after);
  const veil = q.createLinearGradient(0, p.top - 10, 0, p.bottom + 14),
    rim0 = 40 / (p.bottom - p.top + 24);
  veil.addColorStop(0, 'rgba(0,0,0,0)');
  veil.addColorStop(rim0, '#000');
  veil.addColorStop(1 - rim0, '#000');
  veil.addColorStop(1, 'rgba(0,0,0,0)');
  q.globalCompositeOperation = 'destination-in';
  q.fillStyle = veil;
  q.fillRect(0, 0, w, h);
  g.drawImage(sheet, 0, 0);

  // Hairs hang from the price to his entry: green where it went his way, red where it went against him.
  const at = (px: number) => {
    let i = 1;
    while (i < his.length - 1 && his[i]![0] < px) i++;
    const [ax, ay] = his[i - 1]!,
      [bx, by] = his[i]!;
    return bx === ax ? by : ay + (by - ay) * Math.min(1, Math.max(0, (px - ax) / (bx - ax)));
  };
  const pitch = shape === 'wide' ? 5 : 6,
    known = seen.length > 0;
  if (!known) {
    // Nobody recorded the way from the entry to the exit, so none is drawn: only what was won or lost between the two.
    const lift = g.createLinearGradient(0, y1, 0, y0);
    lift.addColorStop(0, alpha(good, 0.5));
    lift.addColorStop(1, alpha(good, 0.05));
    g.fillStyle = lift;
    for (let px = x0 + pitch; px < x1; px += pitch) g.fillRect(Math.round(px), Math.min(y0, y1), 1.6, Math.abs(y1 - y0));
    g.fillStyle = alpha(good, 0.9);
    g.shadowColor = good;
    g.shadowBlur = 18;
    g.fillRect(x0, y1 - 1, x1 - x0, 2);
    g.shadowBlur = 0;
    say('No prices from then', p.m, y0 + p.name * 0.33, p.name * 0.9, 450, ink.dim);
  }
  if (known)
    for (const way of [1, -1]) {
      const color = way > 0 ? ink.rise : ink.fall,
        above = way > 0 === up;
      g.save();
      clip(x0 - 30, above ? 0 : y0, x1 + 40, above ? y0 : h);
      const far = above ? Math.min(...his.map((d) => d[1])) : Math.max(...his.map((d) => d[1]));
      const deep = g.createLinearGradient(0, far, 0, y0);
      deep.addColorStop(0, alpha(color, 0.85));
      deep.addColorStop(1, alpha(color, 0.08));
      g.fillStyle = deep;
      for (let px = x0 + pitch; px < x1; px += pitch) {
        const y = at(px);
        g.fillRect(Math.round(px), Math.min(y, y0), 1.6, Math.abs(y - y0));
      }
      g.beginPath();
      his.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
      g.lineTo(x1, y0);
      g.lineTo(x0, y0);
      const veil = g.createLinearGradient(0, far, 0, y0);
      veil.addColorStop(0, alpha(color, 0.2));
      veil.addColorStop(1, alpha(color, 0));
      g.fillStyle = veil;
      g.fill();
      // The line's own glow has the colour of the side it is on. Red laid over red as light turns orange, so it is laid on as paint.
      if (way > 0) g.globalCompositeOperation = 'lighter';
      for (const [wide, blur, much] of [
        [p.line * 2.6, 34, 0.34],
        [p.line * 1.7, 12, 0.6],
      ] as const) {
        path(his);
        g.lineWidth = wide;
        g.strokeStyle = alpha(color, much);
        g.shadowColor = color;
        g.shadowBlur = blur;
        g.stroke();
      }
      g.restore();
    }
  if (!few)
    for (const c of during) {
      g.fillStyle = 'rgba(236,248,242,.2)';
      g.fillRect(X(c.t + ms), Y(c.h), 1, Math.max(1, Y(c.l) - Y(c.h)));
    }
  if (known) {
    path(his);
    g.lineWidth = few ? p.line * 0.82 : p.line;
    g.strokeStyle = f.won ? '#f1fff4' : '#fff6f5';
    g.stroke();
  }

  // ---------------------------------------------------------------- the exit: the brightest point
  g.save();
  if (f.won) g.globalCompositeOperation = 'lighter';
  const beam = g.createLinearGradient(x1 - 190, 0, right + p.tube, 0),
    share = 190 / (right + p.tube - x1 + 190);
  beam.addColorStop(0, 'rgba(236,250,244,0)');
  beam.addColorStop(share, 'rgba(244,255,250,.95)');
  beam.addColorStop(1, 'rgba(236,250,244,.45)');
  g.fillStyle = beam;
  g.fillRect(x1 - 190, y1 - 0.9, right + p.tube - x1 + 190, 1.8);
  for (const [radius, color, much] of [
    [p.line * 26, good, 0.34],
    [p.line * 9, '#eafff4', 0.5],
  ] as const) {
    const s = g.createRadialGradient(x1, y1, 0, x1, y1, radius);
    s.addColorStop(0, alpha(color, much));
    s.addColorStop(0.4, alpha(color, much * 0.28));
    s.addColorStop(1, alpha(color, 0));
    g.fillStyle = s;
    g.fillRect(x1 - radius, y1 - radius, radius * 2, radius * 2);
  }
  g.restore();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(x1, y1, p.line * 1.9, 0, 7);
  g.fill();
  g.fillStyle = '#101213';
  g.strokeStyle = '#eef5f2';
  g.lineWidth = p.line * 0.62;
  g.beginPath();
  g.arc(x0, y0, p.line * 1.7, 0, 7);
  g.fill();
  g.stroke();

  // ---------------------------------------------------------------- the tube: the whole trade on one scale
  const tx = right + 4,
    tw = p.tube,
    all = f.levels.map((l) => Y(l.at)),
    tTop = Math.min(...all),
    tEnd = Math.max(...all);
  g.fillStyle = 'rgba(0,0,0,.45)';
  g.fillRect(tx - 1, tTop - 1, tw + 2, tEnd - tTop + 2);
  const glass = g.createLinearGradient(tx, 0, tx + tw, 0);
  glass.addColorStop(0, 'rgba(235,246,241,.2)');
  glass.addColorStop(0.2, 'rgba(235,246,241,.05)');
  glass.addColorStop(0.85, 'rgba(235,246,241,.04)');
  glass.addColorStop(1, 'rgba(235,246,241,.16)');
  g.fillStyle = glass;
  g.fillRect(tx, tTop, tw, tEnd - tTop);
  const from = Math.min(y0, y1),
    to = Math.max(y0, y1),
    gained = (exit - entry) * (up ? 1 : -1) >= 0,
    hot = gained ? ink.rise : ink.fall;
  g.save();
  g.shadowColor = hot;
  g.shadowBlur = 22;
  const rod = g.createLinearGradient(0, y1, 0, y0);
  rod.addColorStop(0, gained ? '#e9ffec' : ink.down);
  rod.addColorStop(0.1, hot);
  rod.addColorStop(1, alpha(hot, 0.28));
  g.fillStyle = rod;
  g.fillRect(tx, from, tw, Math.max(2, to - from));
  g.restore();
  g.fillStyle = 'rgba(4,8,6,.42)';
  for (let i = tx + 3; i < tx + tw; i += 4) g.fillRect(i, from, 1.4, to - from);

  // Its marks: a small line from each level to its words, and none over another.
  const gap = p.label * 1.5,
    marks = f.levels.map((l) => ({ l, y: Y(l.at), to: Y(l.at) })).sort((a, b) => a.y - b.y);
  marks.forEach((m, i) => {
    m.to = Math.max(m.to, p.top + p.label * 0.4, i ? marks[i - 1]!.to + gap : 0);
  });
  for (let i = marks.length - 1; i >= 0; i--)
    marks[i]!.to = Math.min(marks[i]!.to, i === marks.length - 1 ? p.bottom - p.label * 0.2 : marks[i + 1]!.to - gap);
  const tone = (l: Level) => (l.kind === 'stop' ? ink.warn : l.kind === 'exit' ? ink.fg : l.kind === 'entry' ? ink.text : ink.soft);
  for (const { l, y, to } of marks) {
    g.strokeStyle = alpha(tone(l).length === 4 ? '#ffffff' : tone(l), l.kind === 'best' ? 0.5 : 0.9);
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(tx - 3, y);
    g.lineTo(tx + tw + 4, y);
    g.lineTo(tx + tw + 14, to);
    g.lineTo(tx + tw + 19, to);
    g.stroke();
    say(l.name, tx + tw + 25, to + p.label * 0.36, p.label, 450, l.kind === 'stop' ? ink.warn : ink.dim);
    say(l.words, w - p.m, to + p.label * 0.36, p.label, l.kind === 'exit' ? 640 : 520, tone(l), 'right');
  }

  // ---------------------------------------------------------------- what was said, what it was
  cut(g, p.m, p.strip - 6, w - p.m, 0.16);
  const free = w - p.m * 2,
    columns = Math.min(p.columns, p.row ? 3 : f.cells.length);
  g.font = font(560, p.value);
  const widths = f.cells.map((c) => {
    g.letterSpacing = '0px';
    g.font = font(450, p.name);
    const n = g.measureText(c.name).width;
    g.font = font(560, p.value);
    return Math.max(n, g.measureText(c.value).width);
  });
  const between = (free - widths.reduce((a, b) => a + b, 0)) / Math.max(1, f.cells.length - 1);
  let run = p.m;
  f.cells.forEach((c, i) => {
    const row = p.row ? Math.floor(i / columns) : 0,
      cx = p.row ? p.m + ((i % columns) * free) / columns : run;
    const y = p.strip + row * p.row + p.name * 1.35;
    say(c.name, cx, y, p.name, 450, ink.dim);
    say(c.value, cx, y + p.value * 1.24, p.value, 560, ink.fg);
    run += widths[i]! + between;
  });
  // The edge of the plate.
  const rim = g.createLinearGradient(0, 0, w, 0);
  rim.addColorStop(0, 'rgba(240,250,246,.1)');
  rim.addColorStop(0.5, 'rgba(240,250,246,.6)');
  rim.addColorStop(1, 'rgba(240,250,246,.1)');
  g.fillStyle = rim;
  g.fillRect(0, 0, w, 1.5);
  g.strokeStyle = 'rgba(240,250,246,.07)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, w - 2, h - 2);
}
