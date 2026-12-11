/**
 * A believable price path for a chart with no real data: empty or demo only, never in place of the API's series.
 * Gaussian steps with clustered volatility, a pinned start and end, smoothed so a step reads as a move, not a pixel; it
 * turns at about a quarter of its points, where a raw walk turns at half and reads as saw teeth. Same seed, same
 * picture. These are plotting positions, not money.
 */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type WalkShape = { count: number; start: number; end: number; volatility: number; seed: number };

export function walk({ count, start, end, volatility, seed }: WalkShape): number[] {
  const r = seeded(seed);
  const gauss = () => {
    let u = 0;
    while (!u) u = r();
    return Math.max(-2.4, Math.min(2.4, Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r())));
  };
  let v = 1;
  const c = [0];
  for (let i = 1; i < count; i++) {
    v = Math.min(1.7, Math.max(0.55, Math.exp(0.92 * Math.log(v) + 0.14 * gauss())));
    c.push((c[i - 1] ?? 0) + gauss() * v);
  }
  const last = c[count - 1] ?? 0;
  const span = Math.max(Math.abs(end - start), start * volatility * 3);
  const k = (span * 0.55) / Math.sqrt(count);
  const raw = c.map((x, i) => start + x * k + (end - start - last * k) * (i / (count - 1)));
  const smooth = (a: number[]) => a.map((x, i) => (i === 0 || i === count - 1 ? x : ((a[i - 1] ?? x) + 2 * x + (a[i + 1] ?? x)) / 4));
  const base = smooth(smooth(smooth(raw)));
  const fine = smooth(c.map(() => gauss() * k * 0.45));
  return base.map((x, i) => (i === 0 || i === count - 1 ? x : x + (fine[i] ?? 0)));
}
