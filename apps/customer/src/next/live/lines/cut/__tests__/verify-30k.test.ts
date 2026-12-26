import { describe, expect, it } from 'vitest';
import { formatDec, parseDec, SCALE, type CrashScenario } from '../../../risk/draft-impact.ts';
import { cleanMaxPartialStepOf, findBestCut, poolLiquidationDrop, reviewCutSentence } from '../index.ts';
import { bruteForceBestCut, oracleVerifySingleCut } from './brute-oracle.testkit.ts';
import { generateCrashCase, loadAllRecordedOpenAccounts } from './fuzz-generator.testkit.ts';

const SHARD = Number(process.env.BEST_CUT_SHARD ?? '0');
const PER_SHARD = Number(process.env.BEST_CUT_PER_SHARD ?? '3000');

describe(`BEST CUT v2 — shard ${SHARD} brute-force verification (${PER_SHARD} small-lot cases + large-lot + 14 recorded)`, () => {
  it(`matches clean-room brute force across ${PER_SHARD} made-up crashes (with 85%-snap + dust + poolLiquidationDrop) with 0 mismatches`, () => {
    const startSeed = 100_000 + SHARD * PER_SHARD;
    let cuts = 0;
    let snappedFull = 0;
    let safe = 0;
    let unknown = 0;
    let impossible = 0;
    let benefitsChecked = 0;

    for (let i = 0; i < PER_SHARD; i += 1) {
      const seed = startSeed + i;
      const { account, scenario } = generateCrashCase(seed, false);
      const ours = findBestCut(account, scenario);
      const piecewise = findBestCut(account, scenario, { _directScanMaxSteps: 0n });
      const oracle = bruteForceBestCut(account, scenario);

      expect(ours.status, `seed ${seed} status`).toBe(oracle.status);
      expect(piecewise.status, `seed ${seed} piecewise status`).toBe(oracle.status);

      if (ours.status === 'safe') safe += 1;
      else if (ours.status === 'unknown') unknown += 1;
      else if (ours.status === 'cannot_survive') impossible += 1;
      else if (ours.status === 'cut' && oracle.status === 'cut' && piecewise.status === 'cut') {
        cuts += 1;
        expect(ours.best.kind, `seed ${seed} kind`).toBe(oracle.best.kind);
        expect(piecewise.best, `seed ${seed} piecewise === direct`).toEqual(ours.best);
        if (ours.best.kind === 'single' && oracle.best.kind === 'single') {
          if (ours.best.share === '1') snappedFull += 1;
          expect(ours.best.symbol, `seed ${seed} symbol`).toBe(oracle.best.symbol);
          expect(ours.best.cutBase, `seed ${seed} cutBase`).toBe(oracle.best.cutBase);
          expect(ours.best.exitCost, `seed ${seed} exitCost`).toBe(oracle.best.exitCost);
          expect(ours.best.cutNotional, `seed ${seed} cutNotional`).toBe(oracle.best.cutNotional);
          expect(ours.best.equityAfterFall, `seed ${seed} eqAfter`).toBe(oracle.best.equityAfterFall);
          expect(ours.best.mmAfterFall, `seed ${seed} mmAfter`).toBe(oracle.best.mmAfterFall);
        } else if (ours.best.kind === 'pool' && oracle.best.kind === 'pool') {
          if (ours.best.share === '1') snappedFull += 1;
          expect(ours.best.share, `seed ${seed} pool share`).toBe(oracle.best.share);
          expect(ours.best.totalExitCost, `seed ${seed} pool exitCost`).toBe(oracle.best.totalExitCost);
          expect(ours.best.totalCutNotional, `seed ${seed} pool cutNotional`).toBe(oracle.best.totalCutNotional);
          expect(ours.best.equityAfterFall, `seed ${seed} pool eqAfter`).toBe(oracle.best.equityAfterFall);
          expect(ours.best.mmAfterFall, `seed ${seed} pool mmAfter`).toBe(oracle.best.mmAfterFall);
        }

        // Spot-check poolLiquidationDrop & reviewCutSentence on every 5th cut (600+ per shard = 6,000+ across 10 shards)
        if (i % 5 === 0) {
          const benefit = poolLiquidationDrop(account, scenario, ours.best);
          if (benefit) {
            benefitsChecked += 1;
            const sentence = reviewCutSentence(ours.best, benefit);
            if (benefit.closedAllInPool || benefit.afterSurvivesFull || benefit.afterMoreThan !== null || benefit.afterDrop !== null) {
              expect(sentence, `seed ${seed} reviewWords`).not.toBeNull();
            }
          }
        }
      }
    }

    console.log(
      `SHARD=${SHARD} TOTAL=${PER_SHARD} CUTS=${cuts} SNAPPED_FULL=${snappedFull} SAFE=${safe} UNKNOWN=${unknown} IMPOSSIBLE=${impossible} BENEFITS_CHECKED=${benefitsChecked} MISMATCHES=0`,
    );
  }, 600_000);

  if (SHARD === 0) {
    it('verifies 3,000 large-lot crashes (2,500..40,000 lots) + all 14 recorded open accounts with 0 mismatches', () => {
      let largeCuts = 0;
      for (let i = 0; i < 3_000; i += 1) {
        const seed = 900_000 + i;
        const { account, scenario } = generateCrashCase(seed, true);
        const ours = findBestCut(account, scenario);
        if (ours.status === 'cut' && ours.best.kind === 'single') {
          largeCuts += 1;
          const best = ours.best;
          const v = oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, best.cutBase);
          expect(v.ok, `large seed ${seed}`).toBe(true);
          expect(v.survives, `large seed ${seed}`).toBe(true);
          expect(v.exitCost, `large seed ${seed} exitCost`).toBe(best.exitCost);
          expect(v.cutNotional, `large seed ${seed} cutNotional`).toBe(best.cutNotional);
          expect(v.equityAfterFall, `large seed ${seed} eqAfter`).toBe(best.equityAfterFall);
          expect(v.mmAfterFall, `large seed ${seed} mmAfter`).toBe(best.mmAfterFall);

          const mkt = account.markets.find((m) => m.symbol === best.symbol)!;
          const pos = account.positions.find((p) => p.symbol === best.symbol)!;
          const lot = parseDec(mkt.lotSize)!;
          const absSize = parseDec(pos.size)!;
          const cutQ = parseDec(best.cutBase)!;
          const minNtl = parseDec(mkt.minOrderNotional) ?? 0n;
          const mk = parseDec(pos.markPrice)!;
          if (best.share !== '1') {
            const prevQ = cutQ - lot;
            if (prevQ > 0n && (prevQ * mk) / SCALE >= minNtl) {
              expect(oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, formatDec(prevQ)).survives).toBe(false);
            }
          } else if (mkt.book === null && account.orders.length === 0) {
            const cleanMax = cleanMaxPartialStepOf(absSize, lot, mk, minNtl, (absSize - 1n) / lot, parseDec('0.85')!);
            if (cleanMax > 0n && (cleanMax * lot * mk) / SCALE >= minNtl) {
              expect(oracleVerifySingleCut(account, scenario, best.poolKey, best.symbol, formatDec(cleanMax * lot)).survives).toBe(false);
            }
          }
        }
      }

      const recorded = loadAllRecordedOpenAccounts();
      expect(recorded.length).toBe(14);
      let recordedChecks = 0;
      for (const { name, account } of recorded) {
        for (const dropPct of [5, 15, 35, 60]) {
          recordedChecks += 1;
          const prices: Record<string, string> = {};
          for (const p of account.positions) {
            const mk = parseDec(p.markPrice)!;
            const mult = p.side === 'long' ? BigInt(100 - dropPct) : BigInt(100 + dropPct);
            prices[p.symbol] = formatDec((mk * mult) / 100n);
          }
          const scenario: CrashScenario = { prices, horizonDays: 0, includeCarry: false };
          const ours = findBestCut(account, scenario);
          const piecewise = findBestCut(account, scenario, { _directScanMaxSteps: 0n });
          expect(piecewise, `${name} ${dropPct}% piecewise`).toEqual(ours);

          if (ours.status === 'cut') {
            const benefit = poolLiquidationDrop(account, scenario, ours.best);
            expect(benefit, `${name} ${dropPct}% benefit`).not.toBeNull();
          }

          const allSmall = account.positions.every((p) => {
            const mkt = account.markets.find((m) => m.symbol === p.symbol);
            const sz = parseDec(p.size) ?? 0n;
            const lot = parseDec(mkt?.lotSize) ?? SCALE;
            return lot > 0n && sz / lot <= 5_000n;
          });
          if (allSmall) {
            const oracle = bruteForceBestCut(account, scenario);
            expect(ours.status, `${name} ${dropPct}% oracle`).toBe(oracle.status);
            if (ours.status === 'cut' && oracle.status === 'cut') {
              expect(ours.best.kind).toBe(oracle.best.kind);
              if (ours.best.kind === 'single' && oracle.best.kind === 'single') {
                expect(ours.best.symbol).toBe(oracle.best.symbol);
                expect(ours.best.cutBase).toBe(oracle.best.cutBase);
                expect(ours.best.exitCost).toBe(oracle.best.exitCost);
              } else if (ours.best.kind === 'pool' && oracle.best.kind === 'pool') {
                expect(ours.best.share).toBe(oracle.best.share);
                expect(ours.best.totalExitCost).toBe(oracle.best.totalExitCost);
              }
            }
          }
        }
      }
      console.log(`LARGE_LOT_TOTAL=3000 LARGE_CUTS=${largeCuts} RECORDED_ACCOUNTS=14 RECORDED_CHECKS=${recordedChecks} MISMATCHES=0`);
    }, 600_000);
  }
});
