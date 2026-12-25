import { describe, expect, it } from 'vitest';
import * as engine from '../draft-impact.ts';
import * as oracle from './independent-oracle.ts';
import { Rng, diffResults, fmtBig, generateCase, parseBig } from './crash-fuzz-harness.ts';

function runBatch(seed: number, count: number) {
  const rng = new Rng(seed);
  let wrong = 0;
  let invariantFails = 0;
  const stats = { safe: 0, danger: 0, unknown: 0, tradeDangers: 0, billDangers: 0, billBeforeLiq: 0, cuts: 0, skips: 0 };
  const lat50: number[] = [];
  const samples: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const { account, draft, scenario, tag } = generateCase(rng, i);
    const resO = oracle.assessDraftImpact(account, draft, scenario);

    stats[resO.status] += 1;
    if (resO.tradesInDanger.length > 0) stats.tradeDangers += 1;
    if (resO.billsInDanger.length > 0) stats.billDangers += 1;
    if (resO.billsInDanger.some((b) => b.beforeLiquidation)) stats.billBeforeLiq += 1;
    if (resO.smallestCut.is === 'cut') stats.cuts += 1;
    if (resO.smallestCut.is === 'skip_order') stats.skips += 1;

    const t0 = performance.now();
    const resE = engine.assessDraftImpact(account, draft, scenario);
    const dt = performance.now() - t0;
    if (account.positions.length >= 50) lat50.push(dt);

    const errs = diffResults(resO, resE);
    if (errs.length > 0) {
      wrong += 1;
      if (samples.length < 10) samples.push(`case#${i} (${tag}): ${errs[0]}`);
    }

    if (resE.smallestCut.is === 'cut' && resE.smallestCut.maxSafeSize) {
      const atCut = oracle.assessDraftImpact(account, { ...draft, size: resE.smallestCut.maxSafeSize }, scenario);
      if (atCut.status !== 'safe') {
        invariantFails += 1;
        if (samples.length < 10) samples.push(`INV-SAFE case#${i}: maxSafe=${resE.smallestCut.maxSafeSize} status=${atCut.status}`);
      }
      const mkt = account.markets.find((m) => m.symbol === draft.symbol)!;
      const nextSz = parseBig(resE.smallestCut.maxSafeSize) + parseBig(mkt.lotSize);
      if (nextSz <= parseBig(draft.size)) {
        const atPlusOne = oracle.assessDraftImpact(account, { ...draft, size: fmtBig(nextSz) }, scenario);
        if (atPlusOne.status === 'safe') {
          invariantFails += 1;
          if (samples.length < 10) samples.push(`INV-MIN case#${i}: nextSz=${fmtBig(nextSz)} was STILL safe`);
        }
      }
    }
    if (resE.smallestCut.is === 'skip_order') {
      const mkt = account.markets.find((m) => m.symbol === draft.symbol)!;
      const oneLot = oracle.assessDraftImpact(account, { ...draft, size: mkt.lotSize }, scenario);
      if (oneLot.status === 'safe') {
        invariantFails += 1;
        if (samples.length < 10) samples.push(`INV-SKIP case#${i}: 1 lot was safe despite skip_order`);
      }
    }
  }

  lat50.sort((a, b) => a - b);
  const latency50Pos =
    lat50.length > 0
      ? {
          n: lat50.length,
          p50Ms: Number(lat50[Math.floor(lat50.length * 0.5)]!.toFixed(3)),
          p95Ms: Number(lat50[Math.floor(lat50.length * 0.95)]!.toFixed(3)),
          p99Ms: Number(lat50[Math.floor(lat50.length * 0.99)]!.toFixed(3)),
          maxMs: Number(lat50[lat50.length - 1]!.toFixed(3)),
        }
      : null;

  return { seed, count, wrong, invariantFails, stats, latency50Pos, samples };
}

describe('WHAT KILLS ME 3x10,000 fresh crashes vs clean-room oracle (676c1ce722)', () => {
  for (const seed of [301301, 302302, 303303]) {
    it(
      `seed ${seed}: 10,000 fresh crashes hold 0 wrong answers and 0 invariant failures`,
      () => {
        const summary = runBatch(seed, 10_000);
        console.log('THREE_BY_TEN_K_RESULT:', JSON.stringify(summary));
        expect(summary.samples).toEqual([]);
        expect(summary.wrong).toBe(0);
        expect(summary.invariantFails).toBe(0);
        expect(summary.latency50Pos!.p99Ms).toBeLessThan(50);
      },
      300_000,
    );
  }
});
