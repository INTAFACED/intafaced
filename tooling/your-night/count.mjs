/** Adds one account to the totals. What counts as "one decision mattered" stands in DEFINITION.md, written before the first run. */
import * as e from './engine.mjs';
import { door } from './door.mjs';
import * as a from './account.mjs';

const d = door({ perMinute: 700 });
const bins = () => ({ '<20': 0, '20-100': 0, '100-500': 0, '500-2k': 0, '2k-10k': 0, '10k+': 0 });
const bin = (v) => {
  const x = Number(e.abs(v) / e.S);
  return x < 20 ? '<20' : x < 100 ? '20-100' : x < 500 ? '100-500' : x < 2000 ? '500-2k' : x < 10000 ? '2k-10k' : '10k+';
};
const plus = (o, k) => {
  o[k] = (o[k] ?? 0) + 1;
};
export const emptyCount = () => ({
  accounts: 0,
  noWholeTrade: 0,
  noLoss: 0,
  under9: 0,
  silent: 0,
  line: 0,
  half: 0,
  half20: 0,
  mattered: 0,
  quarterCut: 0,
  threeQuarterCut: 0,
  anyTrade: 0,
  worse: 0,
  yearCut: 0,
  size: {},
  fate: {},
  loss: bins(),
  lasted: {},
  candles: {},
  night: { spokeTrades: 0, better: 0, worse: 0 },
  year: { counted: 0, notAllSeen: 0, never: 0, better: 0, worse: 0, same: 0 },
  spokePerAccount: {},
  weight: {},
});

export async function countOne(c, user, cls) {
  const before = d.stats.weight,
    now = Date.now(),
    y = await a.readYear(d, user, now),
    done = y.done.filter((t) => t.to >= now - a.YEAR);
  const w = a.worstOf(y);
  if (!w) {
    c.noWholeTrade++;
    return;
  }
  await a.exactFunding(d, y, [w[0]]);
  const then = e.resultOf(w[0]);
  let l = null,
    step = null;
  if (then < 0n) {
    const b = await a.barsFor(d, y, w[0]);
    step = b.step;
    l = a.lived(y, w[0], b.bars);
  }
  // The worst trade is always read to the end. The rest of the year stops after six minutes and then counts as "not all seen".
  const all = await a.allYear(
    d,
    y,
    () => {},
    () => Date.now() - now > 360_000,
  );
  // from here nothing can fail, so an account is counted whole or not at all
  c.accounts++;
  plus(c.size, cls.sizeBucket);
  plus(c.fate, cls.fate);
  if (y.cut) c.yearCut++;
  const lost = done.reduce((s, t) => {
    const r = e.resultOf(t);
    return r < 0n ? s - r : s;
  }, 0n);
  if (then >= 0n) c.noLoss++;
  else {
    const h = (w[0].to - w[0].from) / e.HOUR;
    plus(c.lasted, h <= 24 ? 'a day at most' : h <= 72 ? '1-3 days' : h <= 240 ? '3-10 days' : 'longer');
    plus(c.candles, step);
    plus(c.loss, bin(then));
    if (!l.line) {
      if (e.recordOf(y.done)(w[0].to).count < e.BEFORE) c.under9++;
      else c.silent++;
    } else {
      const saved = l.line.out - then,
        size = e.abs(saved),
        loss = -then;
      c.line++;
      if (saved < 0n) c.worse++;
      if (size * 4n >= loss) c.quarterCut++;
      if (size * 4n >= loss * 3n) c.threeQuarterCut++;
      if (size * 2n >= loss) {
        c.half++;
        if (loss >= 20n * e.S) {
          c.half20++;
          if (size * 10n >= lost) c.mattered++;
        }
      }
    }
  }
  if (
    all.spoke.some((s) => {
      const size = e.abs(s.line.out - s.then),
        loss = -s.then;
      return loss >= 20n * e.S && size * 2n >= loss && size * 10n >= lost;
    })
  )
    c.anyTrade++;
  let net = 0n;
  for (const s of all.spoke) {
    const x = s.line.out - s.then;
    net += x;
    c.night.spokeTrades++;
    if (x > 0n) c.night.better++;
    else if (x < 0n) c.night.worse++;
  }
  if (all.blind || all.left) c.year.notAllSeen++;
  else {
    c.year.counted++;
    if (!all.spoke.length) c.year.never++;
    else if (net > 0n) c.year.better++;
    else if (net < 0n) c.year.worse++;
    else c.year.same++;
  }
  const n = all.spoke.length;
  plus(c.spokePerAccount, n === 0 ? '0' : n <= 2 ? '1-2' : n <= 5 ? '3-5' : n <= 10 ? '6-10' : '11+');
  const used = d.stats.weight - before;
  plus(c.weight, used < 400 ? '<400' : used < 1000 ? '400-1000' : used < 2500 ? '1000-2500' : '2500+');
}
