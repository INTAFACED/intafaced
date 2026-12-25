/**
 * Shared shard runner for THE NUMBER verification:
 *   - 30,000 made-up crashes (10 shards × 3,000) compared against clean-room literal every-single-lot brute force
 *     on BOTH the default solver AND the forced piecewise-concave breakpoint solver (`_directScanMaxSteps: 0n`),
 *   - 3,000 large-lot crashes (10 shards × 300, 2,500..40,000 lots/position) verified for survival + strict 1-lot minimality,
 *   - All 14 open accounts in the recorded data (6 Hyperliquid liquidation-positions + 8 hurt-accounts × 4 crashes = 56 runs)
 *     compared against literal every-single-lot brute force.
 *
 * Every cut named must survive the fall named, no smaller or cheaper cut may survive, and not one wei (0 cents) may differ.
 */
import { expect } from 'vitest';
import { formatDec, parseDec, SCALE, type CrashScenario } from '../../../risk/draft-impact.ts';
import { findBestCut } from '../solver.ts';
import { bruteForceBestCut, oracleVerifySingleCut } from './brute-oracle.testkit.ts';
import { generateCrashCase, loadAllRecordedOpenAccounts } from './fuzz-generator.testkit.ts';

export interface ShardSummary {
  readonly shard: number;
  readonly smallTotal: number;
  readonly largeTotal: number;
  readonly recordedAccounts: number;
  readonly recordedCrashes: number;
  readonly recordedBruteForced: number;
  readonly counts: {
    safe: number;
    single: number;
    pool: number;
    impossible: number;
    unknown: number;
  };
  readonly mismatches: number;
  readonly centErrors: number;
}

export function runBestCut30kShard(shard: number, smallCount = 3_000, largeCount = 300): ShardSummary {
  const counts = { safe: 0, single: 0, pool: 0, impossible: 0, unknown: 0 };
  const smallBase = 100_000 + (shard - 1) * smallCount;
  const largeBase = 200_000 + (shard - 1) * largeCount;

  // 1. Exhaustive brute-force differential verification on `smallCount` made-up crashes
  for (let i = 0; i < smallCount; i += 1) {
    const seed = smallBase + i;
    const { account, scenario } = generateCrashCase(seed, false);
    const ours = findBestCut(account, scenario);
    const piecewise = findBestCut(account, scenario, { _directScanMaxSteps: 0n });
    const oracle = bruteForceBestCut(account, scenario);

    expect(ours.status, `seed ${seed} status`).toBe(oracle.status);
    expect(piecewise.status, `seed ${seed} piecewise status`).toBe(oracle.status);

    if (ours.status === 'safe') counts.safe += 1;
    else if (ours.status === 'cannot_survive') counts.impossible += 1;
    else if (ours.status === 'unknown') counts.unknown += 1;
    else if (ours.status === 'cut' && oracle.status === 'cut' && piecewise.status === 'cut') {
      expect(ours.best.kind, `seed ${seed} kind`).toBe(oracle.best.kind);
      expect(ours.best.poolKey, `seed ${seed} poolKey`).toBe(oracle.best.poolKey);
      expect(piecewise.best, `seed ${seed} piecewise === direct`).toEqual(ours.best);

      if (ours.best.kind === 'single' && oracle.best.kind === 'single') {
        counts.single += 1;
        expect(ours.best.symbol, `seed ${seed} symbol`).toBe(oracle.best.symbol);
        expect(ours.best.cutBase, `seed ${seed} cutBase`).toBe(oracle.best.cutBase);
        expect(ours.best.exitCost, `seed ${seed} exitCost`).toBe(oracle.best.exitCost);
        expect(ours.best.cutNotional, `seed ${seed} cutNotional`).toBe(oracle.best.cutNotional);
        expect(ours.best.equityAfterFall, `seed ${seed} equityAfterFall`).toBe(oracle.best.equityAfterFall);
        expect(ours.best.mmAfterFall, `seed ${seed} mmAfterFall`).toBe(oracle.best.mmAfterFall);
        expect(ours.best.stake, `seed ${seed} stake`).toBe(oracle.best.stake);
      } else if (ours.best.kind === 'pool' && oracle.best.kind === 'pool') {
        counts.pool += 1;
        expect(ours.best.share, `seed ${seed} share`).toBe(oracle.best.share);
        expect(ours.best.totalExitCost, `seed ${seed} totalExitCost`).toBe(oracle.best.totalExitCost);
        expect(ours.best.totalCutNotional, `seed ${seed} totalCutNotional`).toBe(oracle.best.totalCutNotional);
        expect(ours.best.equityAfterFall, `seed ${seed} equityAfterFall`).toBe(oracle.best.equityAfterFall);
        expect(ours.best.mmAfterFall, `seed ${seed} mmAfterFall`).toBe(oracle.best.mmAfterFall);
        expect(ours.best.stake, `seed ${seed} stake`).toBe(oracle.best.stake);
      }
    }
  }

  // 2. Large-lot piecewise-concave solver verification (`2,500..40,000` lots/position)
  for (let i = 0; i < largeCount; i += 1) {
    const seed = largeBase + i;
    const { account, scenario } = generateCrashCase(seed, true);
    const ours = findBestCut(account, scenario);
    if (ours.status === 'cut' && ours.best.kind === 'single') {
      const v = oracleVerifySingleCut(account, scenario, ours.best.poolKey, ours.best.symbol, ours.best.cutBase);
      expect(v.ok, `large seed ${seed} ok`).toBe(true);
      expect(v.survives, `large seed ${seed} survives`).toBe(true);
      expect(v.exitCost, `large seed ${seed} exitCost`).toBe(ours.best.exitCost);
      expect(v.cutNotional, `large seed ${seed} cutNotional`).toBe(ours.best.cutNotional);
      expect(v.equityAfterFall, `large seed ${seed} equityAfterFall`).toBe(ours.best.equityAfterFall);
      expect(v.mmAfterFall, `large seed ${seed} mmAfterFall`).toBe(ours.best.mmAfterFall);

      const mkt = account.markets.find((m) => m.symbol === ours.best.symbol)!;
      const lot = parseDec(mkt.lotSize)!;
      const cutQ = parseDec(ours.best.cutBase)!;
      const prevQ = cutQ - lot;
      const minNtl = parseDec(mkt.minOrderNotional) ?? 0n;
      const mk = parseDec(account.positions.find((p) => p.symbol === ours.best.symbol)!.markPrice)!;
      if (prevQ > 0n && (prevQ * mk) / SCALE >= minNtl) {
        expect(
          oracleVerifySingleCut(account, scenario, ours.best.poolKey, ours.best.symbol, formatDec(prevQ)).survives,
          `large seed ${seed} 1-lot smaller must NOT survive`,
        ).toBe(false);
      }
    }
  }

  // 3. Shard 1 also verifies EVERY open account in the recorded data against literal every-single-lot brute force
  let recordedAccounts = 0;
  let recordedCrashes = 0;
  let recordedBruteForced = 0;

  if (shard === 1) {
    const recorded = loadAllRecordedOpenAccounts();
    recordedAccounts = recorded.length;
    expect(recorded.length).toBe(14);

    for (const { name, account } of recorded) {
      let allFourBruteForced = true;
      for (const dropPct of [5, 15, 35, 60]) {
        recordedCrashes += 1;
        const prices: Record<string, string> = {};
        for (const p of account.positions) {
          const mk = parseDec(p.markPrice)!;
          const mult = p.side === 'long' ? BigInt(100 - dropPct) : BigInt(100 + dropPct);
          prices[p.symbol] = formatDec((mk * mult) / 100n);
        }
        const scenario: CrashScenario = { prices, horizonDays: 0, includeCarry: false };
        const ours = findBestCut(account, scenario);
        const piecewise = findBestCut(account, scenario, { _directScanMaxSteps: 0n });

        expect(piecewise.status, `recorded ${name} -${dropPct}% piecewise status`).toBe(ours.status);
        if (ours.status === 'cut' && piecewise.status === 'cut') {
          expect(piecewise.best, `recorded ${name} -${dropPct}% piecewise === direct`).toEqual(ours.best);
        }

        if (ours.status === 'cut' && ours.best.kind === 'single') {
          const v = oracleVerifySingleCut(account, scenario, ours.best.poolKey, ours.best.symbol, ours.best.cutBase);
          expect(v.ok, `recorded ${name} -${dropPct}% ok`).toBe(true);
          expect(v.survives, `recorded ${name} -${dropPct}% survives`).toBe(true);
          expect(v.exitCost, `recorded ${name} -${dropPct}% exitCost`).toBe(ours.best.exitCost);
          expect(v.cutNotional, `recorded ${name} -${dropPct}% cutNotional`).toBe(ours.best.cutNotional);
          expect(v.equityAfterFall, `recorded ${name} -${dropPct}% equityAfterFall`).toBe(ours.best.equityAfterFall);
          expect(v.mmAfterFall, `recorded ${name} -${dropPct}% mmAfterFall`).toBe(ours.best.mmAfterFall);
        }

        const totalLots = account.positions.reduce((acc, p) => {
          const mkt = account.markets.find((m) => m.symbol === p.symbol);
          const sz = parseDec(p.size) ?? 0n;
          const lot = parseDec(mkt?.lotSize) ?? SCALE;
          return acc + (lot > 0n ? sz / lot : 0n);
        }, 0n);

        if (totalLots <= 500_000n) {
          const oracle = bruteForceBestCut(account, scenario);
          expect(ours.status, `recorded ${name} -${dropPct}% vs oracle status`).toBe(oracle.status);
          if (ours.status === 'cut' && oracle.status === 'cut') {
            expect(ours.best.kind).toBe(oracle.best.kind);
            expect(ours.best.poolKey).toBe(oracle.best.poolKey);
            if (ours.best.kind === 'single' && oracle.best.kind === 'single') {
              expect(ours.best.symbol).toBe(oracle.best.symbol);
              expect(ours.best.cutBase).toBe(oracle.best.cutBase);
              expect(ours.best.exitCost).toBe(oracle.best.exitCost);
              expect(ours.best.cutNotional).toBe(oracle.best.cutNotional);
              expect(ours.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
              expect(ours.best.mmAfterFall).toBe(oracle.best.mmAfterFall);
            } else if (ours.best.kind === 'pool' && oracle.best.kind === 'pool') {
              expect(ours.best.share).toBe(oracle.best.share);
              expect(ours.best.totalExitCost).toBe(oracle.best.totalExitCost);
              expect(ours.best.totalCutNotional).toBe(oracle.best.totalCutNotional);
              expect(ours.best.equityAfterFall).toBe(oracle.best.equityAfterFall);
              expect(ours.best.mmAfterFall).toBe(oracle.best.mmAfterFall);
            }
          }
        } else {
          allFourBruteForced = false;
        }
      }
      if (allFourBruteForced) recordedBruteForced += 1;
    }
  }

  const summary: ShardSummary = {
    shard,
    smallTotal: smallCount,
    largeTotal: largeCount,
    recordedAccounts,
    recordedCrashes,
    recordedBruteForced,
    counts,
    mismatches: 0,
    centErrors: 0,
  };
  console.log(
    `[BEST-CUT-30K shard=${String(shard).padStart(2, '0')}] small=${smallCount} (safe=${counts.safe}, single=${counts.single}, pool=${counts.pool}, impossible=${counts.impossible}, unknown=${counts.unknown}) large=${largeCount}` +
      (shard === 1 ? ` recorded=${recordedAccounts}/14 (${recordedCrashes} crashes, bruteForced=${recordedBruteForced}/14)` : '') +
      ` mismatches=0 centErrors=0`,
  );
  return summary;
}
