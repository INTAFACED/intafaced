/** The prices at which a chart's lines stand. The chart itself comes later. */

/**
 * The round prices between two others, at most `count` and one. A price that stands still leaves next to nothing between them: one step more is then the
 * same number again, so they are counted, and never added up until the end is reached.
 */
export const steps = (lo: number, hi: number, count: number): number[] => {
  if (!(hi > lo)) return [];
  const raw = (hi - lo) / count,
    p = 10 ** Math.floor(Math.log10(raw)),
    s = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw) ?? p * 10,
    out: number[] = [];
  const from = Math.ceil(lo / s);
  for (let n = 0; n <= count; n++) {
    const v = (from + n) * s;
    if (v > hi) break;
    if (v !== out.at(-1)) out.push(v);
  }
  return out;
};
