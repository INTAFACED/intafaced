import { fromScaled, toScaled } from '../../components/amount-input-logic.js';

export interface ScalePoint {
  at: string;
  time?: number;
  tick?: string;
  value: string | null;
  open?: string;
  high?: string;
  low?: string;
  volume?: string;
}
export type ScaleKind = 'balance' | 'pnl' | 'market';
const fixed = (n: string) => toScaled(n, 18);
const abs = (n: bigint) => (n < 0n ? -n : n);
export const difference = (a: string, b: string) => fromScaled(fixed(b) - fixed(a), 18).replace(/\.?0+$/, '');
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const coord = (x: number, y: number) => x + ' ' + y;
const n1 = (n: number) => Math.round(n * 10) / 10;
const n3 = (n: number) => Math.round(n * 1000) / 1000;
type Vertex = { x: number; y: number };
const route = (vertices: readonly Vertex[]) => vertices.map((p, i) => (i ? 'L' : 'M') + coord(n1(p.x), n1(p.y))).join('');

/** A swing closer than this to the next one can't be told from it: the chart then draws the average between them. */
const SWING_PX = 16;
/** Swings of an eighth of the height are told apart from closer by. Nearer than this they are a barcode. */
const SMALL_SWING_PX = 6;
/** A price that only steps to and fro keeps its true size: the height then stands for this part of the price, or five of its ranges. */
const STEP_SHARE = 10n;
const STEP_RANGES = 5n;
const STEP_SLOTS = 40;

function swingsOf(levels: readonly number[], share: number) {
  const size = (Math.max(...levels) - Math.min(...levels)) * share;
  if (size === 0) return 0;
  let count = 0,
    from = levels[0] ?? 0,
    way = 0;
  for (const level of levels) {
    if (way === 0 ? Math.abs(level - from) >= size : (level - from) * way <= -size) {
      way = Math.sign(level - from);
      from = level;
      count++;
    } else if (way !== 0 && (level - from) * way > 0) from = level;
  }
  return count;
}

/** Between two trades the last price still stands, so each slot is the average of the price over its time. */
function averaged(trades: readonly (Vertex & { top: number; bottom: number })[], slots: number, end: number) {
  const first = trades[0];
  if (!first) return { line: [], band: [] };
  const size = (end - first.x) / slots;
  const line: Vertex[] = [],
    range: { left: number; right: number; top: number; bottom: number }[] = [];
  let next = 0,
    held = first;
  for (let slot = 0; slot < slots; slot++) {
    const left = first.x + slot * size,
      right = slot === slots - 1 ? end : left + size;
    let at = left,
      sum = 0,
      top = held.y,
      bottom = held.y;
    for (let trade = trades[next]; trade && (trade.x < right || slot === slots - 1); trade = trades[++next]) {
      sum += held.y * (trade.x - at);
      at = trade.x;
      held = trade;
      top = Math.min(top, trade.top);
      bottom = Math.max(bottom, trade.bottom);
    }
    sum += held.y * (right - at);
    const level = sum / (right - left);
    if (slot === 0) line.push({ x: left, y: level });
    line.push({ x: (left + right) / 2, y: level });
    if (slot === slots - 1) line.push({ x: end, y: level });
    range.push({ left, right, top, bottom });
  }
  // A quiet slot is shaded as far as both its neighbours reach, so it is no hole, and one wide slot spreads over no other.
  const band = range.flatMap(({ left, right, ...own }, i) => {
    const before = range[i - 1] ?? own,
      after = range[i + 1] ?? own;
    const top = Math.min(own.top, Math.max(before.top, after.top)),
      bottom = Math.max(own.bottom, Math.min(before.bottom, after.bottom));
    return [
      { x: left, top, bottom },
      { x: right, top, bottom },
    ];
  });
  return { line, band };
}

export function scaleModel(
  points: readonly ScalePoint[],
  kind: ScaleKind,
  {
    width,
    interval,
    chartValue,
    baseline = 'auto',
    quietBelow,
  }: {
    width: number;
    interval?: number;
    chartValue: (coordinate: string) => number;
    baseline?: string | null | 'auto';
    quietBelow?: bigint;
  },
) {
  const fraction = (v: bigint, d: bigint) => (d === 0n ? 0.5 : chartValue(String((v * 1000000n) / d)) / 1000000);
  const first = points[0],
    last = points.at(-1);
  if (!first || !last) return null;
  const start = first.time ?? 0;
  const duration = (last.time ?? start) - start;
  const timed = points.every(
    (p, i) => p.time !== undefined && Number.isFinite(p.time) && (!i || p.time > (points[i - 1]?.time ?? Infinity)),
  );
  const xs = points.map((p, i) =>
    points.length === 1 ? 500 : 1000 * (timed ? ((p.time ?? start) - start) / duration : i / (points.length - 1)),
  );
  const gap = (i: number) =>
    i > 0 &&
    (!timed ||
      points[i - 1]?.value === null ||
      points[i]?.value === null ||
      (interval !== undefined && (points[i]?.time ?? 0) - (points[i - 1]?.time ?? 0) > interval));
  const runs: number[][] = [];
  let high: string | undefined, low: string | undefined;
  const runFor: number[] = [];
  for (const [i, p] of points.entries()) {
    if (p.value === null) continue;
    const h = p.high ?? p.value,
      l = p.low ?? p.value;
    if (high === undefined || fixed(h) > fixed(high)) high = h;
    if (low === undefined || fixed(l) < fixed(low)) low = l;
    if (!runs.length || gap(i)) runs.push([]);
    runs.at(-1)?.push(i);
    runFor[i] = runs.length - 1;
  }
  if (high === undefined || low === undefined) return null;
  const x = (i: number) => xs[i] ?? 0;
  const end = x(points.length - 1);
  const range = fixed(high) - fixed(low);
  const traded = points.flatMap((p, i) =>
    p.value === null ? [] : [{ i, value: p.value, high: p.high ?? p.value, low: p.low ?? p.value }],
  );
  const market = kind === 'market' && timed && traded.length > 1;
  const part = (v: string) => fraction(fixed(v) - fixed(low), range);
  const swings = market
    ? swingsOf(
        traded.flatMap((p) => [part(p.high), part(p.low), part(p.value)]),
        1 / 2,
      )
    : 0;
  const small =
    market && quietBelow === undefined
      ? swingsOf(
          traded.map((p) => part(p.value)),
          1 / 8,
        )
      : 0;
  const choppy = swings * SWING_PX > width || small * SMALL_SWING_PX > width;
  // It stood at so few prices that a step between two of them would fill the height.
  const steps = market && new Set(traded.map((p) => fixed(p.value))).size * STEP_SLOTS <= points.length;
  // A range under one part in `quietBelow` of the price keeps its true small size in place of the full height.
  const shown =
    quietBelow !== undefined
      ? abs(fixed(high)) / quietBelow
      : choppy || steps
        ? min(abs(fixed(high)) / STEP_SHARE, range * STEP_RANGES)
        : 0n;
  const spare = max(0n, shown - range) / 2n;
  const lo = fixed(low) - spare,
    hi = fixed(high) + spare;
  const level = (v: bigint) => 92 - 84 * fraction(v - lo, hi - lo);
  const y = (v: string) => level(fixed(v));
  const base =
    baseline === null
      ? null
      : baseline !== 'auto'
        ? baseline
        : kind === 'pnl'
          ? '0'
          : kind === 'market' && timed && first.value !== null
            ? (first.open ?? null)
            : null;
  const baseVal = base === null ? null : fixed(base);
  const signal = baseVal === null ? null : baseVal < lo ? 100 : baseVal > hi ? 0 : level(baseVal);
  const hasAbove = baseVal !== null && points.some((p) => p.value !== null && fixed(p.value) > baseVal);
  const allAbove = hasAbove && baseVal !== null && points.every((p) => p.value === null || fixed(p.value) > baseVal);
  const nearest = (at: number) => {
    let l = 0,
      r = xs.length - 1;
    while (l < r) {
      const mid = (l + r) >> 1;
      if (at > (x(mid) + x(mid + 1)) / 2) l = mid + 1;
      else r = mid;
    }
    return l;
  };
  const ribs: Array<{
    from: number;
    to: number;
    x: number;
    top: number;
    bottom: number;
    open: number;
    close: number;
    size: bigint | null;
  }> = [];
  const paths = runs.map((run) => {
    const vertices = run.map((i) => {
      const v = points[i]?.value;
      return { x: n1(x(i)), y: v == null ? 0 : n1(y(v)) };
    });
    const crest = vertices
      .map((point, j) => {
        const prev = vertices[j - 1];
        if (!prev) return 'M' + coord(point.x, point.y);
        const absolute = 'L' + coord(point.x, point.y);
        const relative = 'l' + coord(n1(point.x - prev.x), n1(point.y - prev.y));
        return relative.length < absolute.length ? relative : absolute;
      })
      .join('');
    const a = run[0] ?? 0,
      b = run.at(-1) ?? a;
    const single = a === b;
    const step = Math.max(1, Math.ceil(run.length / Math.max(1, (width * (x(b) - x(a))) / 5000)));
    for (let j = 0; j < run.length; j += step) {
      const i = run[j] ?? a,
        end = run[Math.min(j + step - 1, run.length - 1)] ?? i;
      const from = kind === 'balance' && j > 0 ? i - 1 : i;
      const p = points[from],
        q = points[end];
      if (p?.value == null || q?.value == null) continue;
      const open = fixed(p.open ?? p.value);
      let top = open,
        bottom = open;
      let size: bigint | null = kind === 'balance' && from !== end ? abs(fixed(q.value) - open) : null;
      let volume: bigint | null = 0n;
      for (let k = from; k <= end; k++) {
        const row = points[k];
        if (row?.value == null) continue;
        top = max(top, fixed(row.high ?? row.value));
        bottom = min(bottom, fixed(row.low ?? row.value));
        volume = row.volume === undefined || volume === null ? null : volume + fixed(row.volume);
      }
      if (kind === 'market') size = volume;
      ribs.push({
        from,
        to: end,
        x: (x(i) + x(end)) / 2,
        top: level(top),
        bottom: level(bottom),
        open: level(open),
        close: level(fixed(q.value)),
        size,
      });
    }
    let mark: { x1: number; x2: number; y: number } | undefined;
    if (single && vertices[0]) {
      const cx = x(a);
      const desired = ((width <= 120 ? 1.75 : 5) / Math.max(1, width)) * 1000;
      const gapLeft = a > 0 ? cx - x(a - 1) : Infinity;
      const gapRight = a < points.length - 1 ? x(a + 1) - cx : Infinity;
      const w = Math.min(desired, Math.min(gapLeft, gapRight) * 0.6);
      const x1 = n3(Math.max(0, Math.min(1000 - w, cx - w / 2)));
      const x2 = n3(Math.min(1000, x1 + w));
      mark = { x1, x2, y: vertices[0].y };
    }
    let gain = '';
    if (hasAbove && baseVal !== null) {
      if (allAbove) gain = mark ? 'M' + mark.x1 + ' ' + mark.y + 'H' + mark.x2 : crest;
      else if (single) {
        const v = points[a]?.value;
        if (v != null && fixed(v) > baseVal && mark) gain = 'M' + mark.x1 + ' ' + mark.y + 'H' + mark.x2;
      } else {
        const segs: string[] = [];
        let openSeg = false;
        for (let k = 0; k < run.length - 1; k++) {
          const i0 = run[k],
            i1 = run[k + 1],
            p0 = vertices[k],
            p1 = vertices[k + 1];
          const v0 = i0 === undefined ? null : points[i0]?.value;
          const v1 = i1 === undefined ? null : points[i1]?.value;
          const aboveSeg = (v0 != null && fixed(v0) > baseVal) || (v1 != null && fixed(v1) > baseVal);
          if (aboveSeg && p0 && p1) {
            segs.push(openSeg ? 'L' + coord(p1.x, p1.y) : 'M' + coord(p0.x, p0.y) + ' L' + coord(p1.x, p1.y));
            openSeg = true;
          } else openSeg = false;
        }
        gain = segs.join(' ');
      }
    }
    return {
      vertices,
      mark,
      crest: mark ? 'M' + mark.x1 + ' ' + mark.y + 'H' + mark.x2 : crest,
      gain,
      area: single ? '' : crest + 'L' + n1(x(b)) + ' 100L' + n1(x(a)) + ' 100Z',
    };
  });
  const known = traded.map((p) => ({ x: x(p.i), y: y(p.value), top: y(p.high), bottom: y(p.low) }));
  const slots = Math.max(4, Math.floor((width * (end - (known[0]?.x ?? 0))) / 1000 / SWING_PX));
  let face = paths.map((p) => p.area).join(''),
    held = '',
    band = '',
    average = '',
    whole = '';
  if (choppy) {
    const drawn = averaged(known, slots, end);
    average = route(drawn.line);
    const mean = drawn.line.at(-1),
      latest = known.at(-1);
    if (mean && latest) held = route([mean, { x: end, y: latest.y }]);
    face = average + 'L' + n1(end) + ' 100L' + n1(known[0]?.x ?? 0) + ' 100Z';
    band = route([...drawn.band.map((b) => ({ x: b.x, y: b.top })), ...drawn.band.map((b) => ({ x: b.x, y: b.bottom })).reverse()]) + 'Z';
  } else if (market && (runs.length > 1 || (runs.at(-1)?.at(-1) ?? 0) < points.length - 1)) {
    // Without a trade the last price still stands: the outline stays level there and turns at the next trade.
    const outline: Vertex[] = [];
    for (const [r, run] of runs.entries()) {
      const vertices = run.map((i) => ({ x: x(i), y: y(points[i]?.value ?? low) }));
      const before = outline.at(-1),
        from = vertices[0];
      if (before && from) {
        outline.push({ x: from.x, y: before.y });
        held += route([before, { x: from.x, y: before.y }, from]);
      }
      outline.push(...vertices);
      const tail = outline.at(-1);
      if (r === runs.length - 1 && tail && tail.x < end) {
        outline.push({ x: end, y: tail.y });
        held += route([tail, { x: end, y: tail.y }]);
      }
    }
    whole = route(outline);
    face = whole + 'L' + n1(end) + ' 100L' + n1(outline[0]?.x ?? 0) + ' 100Z';
  }
  const peak = ribs.reduce((v, r) => max(v, r.size ?? 0n), 0n);
  const activity = ribs.map((r) => ({
    ...r,
    amount: r.size === null ? null : fromScaled(r.size, 18).replace(/\.?0+$/, ''),
    height: peak === 0n ? 0 : 20 * fraction(r.size ?? 0n, peak),
  }));
  const middle = nearest(500);
  const ticks = points.length === 1 ? [0] : x(middle) > 340 && x(middle) < 660 ? [0, middle, points.length - 1] : [0, points.length - 1];
  return {
    high,
    low,
    flat: high === low || fixed(high) === fixed(low),
    face,
    held,
    band,
    average,
    whole,
    signal,
    hasAbove,
    allAbove,
    paths,
    activity,
    ticks,
    timed,
    x,
    y,
    nearest,
    runFor,
    hasGap: runs.length > 1 || points.some((p) => p.value === null),
  };
}

export function precision(distance: number, count: number) {
  const t = Math.min(1, Math.max(0, (Math.abs(distance) - 12) / 96));
  const limit = count > 135 ? 16 : count > 75 ? 8 : count > 20 ? 4 : 2;
  return limit ** (t * t * (3 - 2 * t));
}
export function advance(x: number, { dx, oldY, newY }: { dx: number; oldY: number; newY: number }, count: number) {
  const n = Math.min(64, Math.max(1, Math.ceil(Math.abs(newY - oldY) / 4)));
  for (let i = 0; i < n; i++) x += dx / n / precision(oldY + ((newY - oldY) * (i + 0.5)) / n, count);
  return x;
}
