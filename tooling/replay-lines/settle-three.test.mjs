/**
 * Planted-account verification tests for `settle-three.mjs` and `settle-three-rollup.mjs`.
 *
 * Proves every audited fix before touching real accounts:
 *   1. Exact `leave.ts:46` (`proposeStop`) vs `dangers.ts:77` (`shield`) vs `0.5x`/`1.0x` worst-day vs `8%`.
 *   2. Exact "one bad day can't ruin you" tracker: >50% single-day trading loss triggers ruin; a 60% withdrawal does NOT!
 *   3. `Next Clip` lot-by-lot bias elimination: averaging-down trade that recovers to small profit (or even slight net loss
 *      where the second lot profited!) MUST show blocking the cheaper add HURTS by the exact lot PnL!
 *   4. `Next Clip` blowout rescue: averaging-down trade that crashes/liquidates saves exact dollars & survives liquidation;
 *      split partial fills of the SAME `orderId` are NEVER misclassified as a second clip!
 *   5. `Stop Ratchet` live open size (NEVER `t.peak`): scaling out 80% before pullback closes ONLY the 20% still open,
 *      AND cautious mode never cheats inside a single coarse `1h` bar (adversarial intra-bar bound + fine-only control).
 *   6. Exact zero-trigger identity (`spokenCautious === 0 => cDelta === 0n` AND `spokenGenerous === 0 => gDelta === 0n`)
 *      plus exact global ex-top-3 outlier subtraction and median hurt-account cost across merged shards.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDailyIndex } from './beta-two.mjs';
import { buildMarginTiers, parseDec, ZERO } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { simulatePath } from './guardian.mjs';
import { computeS7StopPrice, evaluateSettleThreeOnAccount } from './settle-three.mjs';
import {
  createSettleThreeRollup,
  finalizeSettleThreeRollup,
  foldSettleThreeIntoRollup,
  mergeSettleThreeRollups,
  renderSettleThreeMarkdown,
  summarizeArm,
} from './settle-three-rollup.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const BASE_DAY = Date.UTC(2026, 6, 1, 0, 0, 0);

const MARKET_MAP = new Map([
  ['BTC', { coin: 'BTC', maxLeverage: 40, tiers: buildMarginTiers([{ from: '0', maxLeverage: 40 }], 40) }],
  ['SOL', { coin: 'SOL', maxLeverage: 20, tiers: buildMarginTiers([{ from: '0', maxLeverage: 20 }], 20) }],
]);

/** Build 20 daily BTC bars prior to `BASE_DAY` with an exact 16% worst-day drop (`100 -> 84`) and 16% rise. */
function makeDailyCandles(coin = 'BTC', worstDropPct = 16) {
  const bars = [];
  for (let d = -20; d < 0; d += 1) {
    const t = BASE_DAY + d * DAY_MS;
    if (d === -5) {
      const low = (100 - worstDropPct).toFixed(2);
      const high = (100 + worstDropPct).toFixed(2);
      bars.push([t, '100', high, low, '100']);
    } else {
      bars.push([t, '100', '102', '98', '100']);
    }
  }
  return bars;
}

test('S1: exact app proposeStop vs dangers.ts shield vs 0.5x/1.0x worst-day vs 8% entry stop', () => {
  const candlesByCoin = normalizeCandles({ BTC: { '1d': makeDailyCandles('BTC', 16) } });
  const dailyIndex = buildDailyIndex(candlesByCoin);

  // 10x BTC long: equity $1,000, size 100 @ $100 = $10,000 notional -> room ~= 8.75%
  // offer.ts: 10000 * (share + 0.001) * 12.5 <= 1000 => share <= 0.007 => discrete grid picks 0.5%!
  const open10x = [{ coin: 'BTC', size: parseDec('100'), mark: parseDec('100'), entry: parseDec('100') }];
  const eq10x = parseDec('1000');

  const shield10x = computeS7StopPrice(open10x, 'BTC', eq10x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'danger_fix');
  const prop10x = computeS7StopPrice(open10x, 'BTC', eq10x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'propose_stop');
  const halfWd10x = computeS7StopPrice(open10x, 'BTC', eq10x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'half_worst_day');
  const fullWd10x = computeS7StopPrice(open10x, 'BTC', eq10x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'full_worst_day');
  const safe8_10x = computeS7StopPrice(open10x, 'BTC', eq10x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'entry_8pct_safe');

  assert.equal(shield10x.away, parseDec('0.005'), '10x danger.fix should pick 0.5% stop');
  assert.equal(prop10x.away, parseDec('0.005'), '10x proposeStop should pick 0.5% stop');
  // room ~= 8.75%, 0.85 * room ~= 7.4375%; 0.5 * 16% = 8% -> capped strictly inside room at ~7.43%
  assert.ok(halfWd10x.away > parseDec('0.07') && halfWd10x.away < parseDec('0.08'), '0.5x worst-day capped safely before liq');
  assert.equal(fullWd10x.away, halfWd10x.away, '1.0x worst-day also capped safely at 0.85 * room on 10x');
  assert.equal(safe8_10x.away, halfWd10x.away, '8% safe stop capped safely at 0.85 * room on 10x');

  // 2x BTC long: equity $5,000, size 100 @ $100 = $10,000 notional -> room ~= 49%
  const eq2x = parseDec('5000');
  const prop2x = computeS7StopPrice(open10x, 'BTC', eq2x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'propose_stop');
  const halfWd2x = computeS7StopPrice(open10x, 'BTC', eq2x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'half_worst_day');
  const fullWd2x = computeS7StopPrice(open10x, 'BTC', eq2x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'full_worst_day');
  const safe8_2x = computeS7StopPrice(open10x, 'BTC', eq2x, MARKET_MAP, dailyIndex, BASE_DAY + HOUR_MS, 'entry_8pct_safe');

  assert.equal(prop2x.away, parseDec('0.03'), '2x proposeStop gets full 3%');
  assert.equal(halfWd2x.away, parseDec('0.08'), '2x half worst-day gets full 0.5 * 16% = 8%');
  assert.equal(fullWd2x.away, parseDec('0.16'), '2x full worst-day gets full 16%');
  assert.equal(safe8_2x.away, parseDec('0.08'), '2x 8% safe gets full 8%');
});

test('S2: one-bad-day ruin tracker ignores 60% withdrawals and catches >50% single-day trading loss', () => {
  const candlesByCoin = normalizeCandles({
    BTC: {
      '1d': makeDailyCandles('BTC', 16),
      '1h': [
        [BASE_DAY, '100', '100', '100', '100'],
        [BASE_DAY + HOUR_MS, '100', '100', '94', '94'],
      ],
    },
  });
  const dailyIndex = buildDailyIndex(candlesByCoin);

  // Account A: starts with $1,000, withdraws $700, makes 0 trading loss -> MUST NOT be ruined!
  const acctWithdraw = reconstructAccount(
    {
      id: 'withdraw_only',
      initialCash: '1000',
      moves: [{ what: 'withdraw', amount: '-700', worth: '-700', atMs: BASE_DAY + HOUR_MS }],
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '1',
          before: '0',
          made: '0',
          taker: true,
          fee: '0.05',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 2 * HOUR_MS,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '100',
          size: '1',
          before: '1',
          made: '0',
          taker: true,
          fee: '0.05',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 3 * HOUR_MS,
        },
      ],
    },
    { candlesByCoin, marketMap: MARKET_MAP },
  );
  const resW = evaluateSettleThreeOnAccount(acctWithdraw, dailyIndex);
  assert.equal(resW.baseline.lostHalfSettled, false, '70% withdrawal must NEVER count as >50% trading loss');
  assert.equal(resW.baseline.ruinedSettled, false);
  // Also verify baseline finalEquity matches guardian.mjs simulatePath identically!
  const guardianBase = simulatePath(acctWithdraw, { kind: 'baseline' }, { cautious: true });
  assert.equal(resW.baseline.finalEquityBig, guardianBase.finalEquity, 'baseline equity matches guardian.mjs to the wei');

  // Account B: starts with $1,000, 10x long BTC (100 BTC @ $100), drops 6% -> loses $600 (60% in 1 day) -> RUINED in baseline, SAVED by app stop!
  const acctCrash = reconstructAccount(
    {
      id: 'half_day_crash',
      initialCash: '1000',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '100',
          before: '0',
          made: '0',
          taker: true,
          fee: '5',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 10 * MIN_MS,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '94',
          size: '100',
          before: '100',
          made: '-600',
          taker: true,
          fee: '4.7',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 2 * HOUR_MS,
        },
      ],
    },
    { candlesByCoin, marketMap: MARKET_MAP },
  );
  const resC = evaluateSettleThreeOnAccount(acctCrash, dailyIndex);
  assert.equal(resC.baseline.lostHalfSettled, true, '60% trading loss in one day MUST trigger lostHalfSettled');
  assert.equal(resC.baseline.ruinedSettled, true);
  assert.equal(
    resC.arms.s7_app_propose_stop.cautious.ruinedSettled,
    false,
    '0.5% app stop cuts loss near -$75 -> SAVES from >50% day ruin',
  );
  assert.ok(resC.arms.s7_app_propose_stop.cautiousDeltaBig > parseDec('400'), 'app stop saves >$400 on straight 6% crash');
});

test('S3: Next Clip eliminates behind-share bias on averaging-down recovery (MUST show HURT when cheaper lot made money!)', () => {
  const candlesByCoin = normalizeCandles({
    BTC: { '1d': makeDailyCandles('BTC', 16), '1h': [[BASE_DAY, '100', '100', '95', '98']] },
  });
  const dailyIndex = buildDailyIndex(candlesByCoin);

  // Planted proof of SYSTEM's exact code audit bug:
  //   1. Buy 10 BTC @ $100 (cost $1,000)
  //   2. Price falls 4% to $96 -> Buy +10 BTC @ $96 (avg entry = $98)
  //   3. Price recovers to $97.50 -> Close all 20 BTC @ $97.50
  //      - Baseline PnL: 10*(-$2.50) + 10*(+$1.50) = -$10 (overall losing trade!)
  //      - Old `ideas100.mjs` saw losing trade (-$10) * behind(0.5) => FALSELY claimed +$5 HELPED!
  //      - True Next Clip (blocking the $96 lot): keeps ONLY 10 BTC @ $100 -> closes @ $97.50 for -$25!
  //      - TRUE delta = -$25 - (-$10) = -$15 (HURT!! Blocking the cheaper lot COST the trader $15!)
  const acct = reconstructAccount(
    {
      id: 'next_clip_recovery_bias_check',
      initialCash: '5000',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '10',
          before: '0',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 10 * MIN_MS,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'buy',
          price: '96',
          size: '10',
          before: '10',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 30 * MIN_MS,
        },
        {
          orderId: 'o3',
          coin: 'BTC',
          side: 'sell',
          price: '97.5',
          size: '20',
          before: '20',
          made: '-10',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 50 * MIN_MS,
        },
      ],
    },
    { candlesByCoin, marketMap: MARKET_MAP },
  );

  const res = evaluateSettleThreeOnAccount(acct, dailyIndex);
  const nc = res.arms.next_clip_1pct;
  assert.equal(nc.spokenCautious, 1, 'blocked the 4% underwater add');
  assert.equal(nc.cautiousDeltaBig, parseDec('-15'), 'EXACT true lot-by-lot delta MUST be -$15 (HURT), never +$5!');
  assert.equal(nc.generousDeltaBig, parseDec('-15'));
});

test('S4: Next Clip saves blowout AND never blocks split partial fills of the same opening orderId', () => {
  const candlesByCoin = normalizeCandles({
    BTC: { '1d': makeDailyCandles('BTC', 16), '1h': [[BASE_DAY, '100', '100', '80', '82']] },
  });
  const dailyIndex = buildDailyIndex(candlesByCoin);

  // Split opening order `o1` fills 5 @ $100 then 5 @ $99 (same orderId -> MUST NOT trigger Next Clip!)
  // Later NEW order `o2` adds 10 @ $95 (underwater > 3% -> BLOCKED!)
  // Price crashes to $85 -> baseline loses 5*15 + 5*14 + 10*10 = -$245; Next Clip loses only -$145 -> saves EXACT +$100!
  const acct = reconstructAccount(
    {
      id: 'next_clip_blowout_and_split',
      initialCash: '5000',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '5',
          before: '0',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 10 * MIN_MS,
        },
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '99',
          size: '5',
          before: '5',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 10 * MIN_MS + 1,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'buy',
          price: '95',
          size: '10',
          before: '10',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 30 * MIN_MS,
        },
        {
          orderId: 'o3',
          coin: 'BTC',
          side: 'sell',
          price: '85',
          size: '20',
          before: '20',
          made: '-245',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 50 * MIN_MS,
        },
      ],
    },
    { candlesByCoin, marketMap: MARKET_MAP },
  );

  const res = evaluateSettleThreeOnAccount(acct, dailyIndex);
  assert.equal(res.arms.next_clip_03pct.spokenCautious, 1, 'same-orderId split fill at $99 ignored; only o2 at $95 blocked');
  assert.equal(res.arms.next_clip_03pct.cautiousDeltaBig, parseDec('100'), 'exact $100 loss avoided on blocked o2 lot');
  assert.equal(res.arms.next_clip_3pct.cautiousDeltaBig, parseDec('100'));
});

test('S5: Stop Ratchet closes ONLY live open size (never t.peak), enforces cautious adversarial coarse-bar bound, and fine-only control', () => {
  // Part A: Live open size test on 5m candles:
  //   - Open 100 BTC @ $100
  //   - Price rallies to $110 (+10%) on 5m bar 1 (arms +6% / 3% ratchet, stop = $106.70)
  //   - Trader takes profit on 80 BTC @ $110 -> ONLY 20 BTC remains open!
  //   - Price crashes on 5m bar 2 to $90, trader closes remaining 20 BTC @ $90.
  //   - Old `ideas100.mjs` closed `t.peak` (100 BTC) -> 5x hallucinated delta!
  //   - True carry-forward closes ONLY the 20 BTC still open at ~$106.70 vs $90 => ~$334 gain (NEVER ~$1,670)!
  const candlesFine = normalizeCandles({
    BTC: {
      '1d': makeDailyCandles('BTC', 16),
      '5m': [
        [BASE_DAY + 5 * MIN_MS, '100', '110', '100', '110'],
        [BASE_DAY + 15 * MIN_MS, '110', '110', '90', '90'],
      ],
    },
  });
  const dailyIndexFine = buildDailyIndex(candlesFine);
  const acctLiveSize = reconstructAccount(
    {
      id: 'ratchet_live_size_only',
      initialCash: '20000',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '100',
          before: '0',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 1 * MIN_MS,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '110',
          size: '80',
          before: '100',
          made: '800',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 11 * MIN_MS,
        },
        {
          orderId: 'o3',
          coin: 'BTC',
          side: 'sell',
          price: '90',
          size: '20',
          before: '20',
          made: '-200',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 25 * MIN_MS,
        },
      ],
    },
    { candlesByCoin: candlesFine, marketMap: MARKET_MAP },
  );
  const resFine = evaluateSettleThreeOnAccount(acctLiveSize, dailyIndexFine);
  const r63 = resFine.arms.stop_ratchet_6_3;
  const rFine = resFine.arms.stop_ratchet_fine_6_3;
  // 20 BTC * ($106.70 - $90) = +$334 generous (minus small taker fee); must be < $400 (proving NEVER 100 BTC peak = $1,670!)
  assert.ok(
    r63.generousDeltaBig > parseDec('300') && r63.generousDeltaBig < parseDec('350'),
    `expected ~$333 on 20 live BTC, got ${r63.generousDelta}`,
  );
  assert.ok(r63.cautiousDeltaBig > parseDec('300') && r63.cautiousDeltaBig < parseDec('350'));
  assert.equal(rFine.cautiousDeltaBig, r63.cautiousDeltaBig, 'fine-only arm matches on 5m candles');
  assert.equal(r63.ratchet.triggersFine, 1);

  // Part B: Coarse 1h bar conservative non-cheat check:
  //   - Open 10 BTC @ $100
  //   - Single 1h bar: open=$100, low=$99, high=$112, close=$104 (range 11.6% >= 3% trail, guaranteed peak-before-close pullback!)
  //   - Trader then closes at $120!
  //   - Generous (open->low->high->close): exits at $112*0.97 = $108.64 (losing -$113.60 vs $120)
  //   - Cautious: caps exit conservatively at $104 - 25bps (never credits inflated $108.64 peak exit inside coarse bar!) -> loses >$160 AND flags ambiguous!
  //   - `stop_ratchet_fine_6_3` skips 1h coarse bars completely -> spoken = 0, delta = 0!
  const candlesCoarse = normalizeCandles({
    BTC: {
      '1d': makeDailyCandles('BTC', 16),
      '1h': [[BASE_DAY + HOUR_MS, '100', '112', '99', '104']],
    },
  });
  const dailyIndexCoarse = buildDailyIndex(candlesCoarse);
  const acctCoarse = reconstructAccount(
    {
      id: 'ratchet_coarse_ambiguous',
      initialCash: '5000',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '10',
          before: '0',
          made: '0',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 5 * MIN_MS,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '120',
          size: '10',
          before: '10',
          made: '200',
          taker: true,
          fee: '0',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 3 * HOUR_MS,
        },
      ],
    },
    { candlesByCoin: candlesCoarse, marketMap: MARKET_MAP },
  );
  const resCoarse = evaluateSettleThreeOnAccount(acctCoarse, dailyIndexCoarse);
  assert.equal(resCoarse.arms.stop_ratchet_6_3.ratchet.triggersCoarse, 1);
  assert.equal(resCoarse.arms.stop_ratchet_6_3.ratchet.triggersAmbiguous, 1, 'coarse wide bar MUST be flagged ambiguous');
  assert.ok(
    resCoarse.arms.stop_ratchet_6_3.cautiousDeltaBig < resCoarse.arms.stop_ratchet_6_3.generousDeltaBig,
    'cautious conservative exit strictly worse than generous peak-guess',
  );
  assert.ok(
    resCoarse.arms.stop_ratchet_6_3.cautiousDeltaBig < parseDec('-160'),
    'cautious caps exit at $104 - slippage rather than $108.64',
  );
  assert.equal(resCoarse.arms.stop_ratchet_fine_6_3.spokenCautious, 0, 'fine-only control refuses to guess inside 1h bar');
  assert.equal(resCoarse.arms.stop_ratchet_fine_6_3.cautiousDeltaBig, ZERO);
});

test('S6: zero-trigger identity, global ex-top-3 outlier subtraction, and hurt median across merged shards', () => {
  const candlesByCoin = normalizeCandles({
    BTC: { '1d': makeDailyCandles('BTC', 16), '5m': [[BASE_DAY + 5 * MIN_MS, '100', '101', '99.9', '100.5']] },
  });
  const dailyIndex = buildDailyIndex(candlesByCoin);

  // Tiny calm trade (1x leverage, +0.5% move): `wd_liq`, `next_clip`, `stop_ratchet` NEVER trigger -> exact 0n drift!
  const calmAcct = reconstructAccount(
    {
      id: 'calm_zero_trigger',
      initialCash: '1000',
      fills: [
        {
          orderId: 'o1',
          coin: 'BTC',
          side: 'buy',
          price: '100',
          size: '1',
          before: '0',
          made: '0',
          taker: true,
          fee: '0.05',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 1 * MIN_MS,
        },
        {
          orderId: 'o2',
          coin: 'BTC',
          side: 'sell',
          price: '100.5',
          size: '1',
          before: '1',
          made: '0.5',
          taker: true,
          fee: '0.05',
          feeCoin: 'USDC',
          liquidates: false,
          atMs: BASE_DAY + 20 * MIN_MS,
        },
      ],
    },
    { candlesByCoin, marketMap: MARKET_MAP },
  );
  const calmRes = evaluateSettleThreeOnAccount(calmAcct, dailyIndex);
  assert.equal(calmRes.arms.s7_wd_liq__propose_stop.spokenCautious, 0);
  assert.equal(calmRes.arms.s7_wd_liq__propose_stop.cautiousDeltaBig, ZERO);
  assert.equal(calmRes.arms.next_clip_03pct.spokenCautious, 0);
  assert.equal(calmRes.arms.next_clip_03pct.cautiousDeltaBig, ZERO);
  assert.equal(calmRes.arms.stop_ratchet_6_3.spokenCautious, 0);
  assert.equal(calmRes.arms.stop_ratchet_6_3.cautiousDeltaBig, ZERO);

  // Verify shard merge, ex-top-3 positive & abs subtraction, hurt median, and markdown rendering
  const s1 = createSettleThreeRollup({ shardIndex: 1, shardTotal: 2 });
  const s2 = createSettleThreeRollup({ shardIndex: 2, shardTotal: 2 });

  // Inject synthetic fold outputs across 5 holdout-equivalent accounts (put 4 into shard1, 4 into shard2 so train/holdout populated)
  const makeSyntheticEval = (deltaStr, baseRuined = false, stratRuined = false) => {
    const d = parseDec(deltaStr);
    const out = {
      accountCapital: '1000',
      accountCapitalBig: parseDec('1000'),
      spanDays: 40,
      spanMonths: 40 / 30,
      totalOrders: 20,
      baseline: {
        finalEquity: '1000',
        finalEquityBig: parseDec('1000'),
        hadForcedClose: baseRuined,
        lostHalfSettled: baseRuined,
        ruinedSettled: baseRuined,
        lostHalfIntraday: baseRuined,
        ruinedIntraday: baseRuined,
        liquidations: baseRuined ? 1 : 0,
      },
      arms: {},
    };
    for (const spec of [
      's7_app_danger_fix',
      's7_app_propose_stop',
      's7_half_worst_day',
      's7_full_worst_day',
      's7_entry_8pct_safe',
      's7_entry_8pct_raw',
      's7_wd_liq__danger_fix',
      's7_wd_liq__propose_stop',
      's7_wd_liq__half_wd',
      's7_wd_liq__full_wd',
      's7_wd_liq__8pct_safe',
      'next_clip_03pct',
      'next_clip_1pct',
      'next_clip_3pct',
      'stop_ratchet_6_3',
      'stop_ratchet_8_4',
      'stop_ratchet_10_5',
      'stop_ratchet_fine_6_3',
      'stop_ratchet_fine_8_4',
    ]) {
      out.arms[spec] = {
        id: spec,
        spokenCautious: d === ZERO ? 0 : 2,
        spokenGenerous: d === ZERO ? 0 : 2,
        stopsHitCautious: d === ZERO ? 0 : 1,
        stopsHitGenerous: d === ZERO ? 0 : 1,
        stopUnplaceable: 0,
        trueLiqRescuesCautious: 0,
        trueLiqRescuesGenerous: 0,
        blockedAddsCautious: 0,
        spanDays: 40,
        spanMonths: 40 / 30,
        firesPerOrderCautious: 0.1,
        firesPerMonthCautious: 1.5,
        cautiousDelta: deltaStr,
        generousDelta: deltaStr,
        cautiousDeltaBig: d,
        generousDeltaBig: d,
        cautious: {
          hadForcedClose: stratRuined,
          lostHalfSettled: stratRuined,
          ruinedSettled: stratRuined,
          lostHalfIntraday: stratRuined,
          ruinedIntraday: stratRuined,
          liquidations: stratRuined ? 1 : 0,
        },
        generous: {
          hadForcedClose: stratRuined,
          lostHalfSettled: stratRuined,
          ruinedSettled: stratRuined,
          lostHalfIntraday: stratRuined,
          ruinedIntraday: stratRuined,
          liquidations: stratRuined ? 1 : 0,
        },
        ratchet: {
          triggersTotal: 0,
          triggersFine: 0,
          triggersCoarse: 0,
          triggersAmbiguous: 0,
          triggersOnFill: 0,
          fineBarsSeen: 0,
          coarseBarsSeen: 0,
          genTriggersTotal: 0,
          genTriggersFine: 0,
          genTriggersCoarse: 0,
        },
      };
    }
    return out;
  };

  // In shard 1: seq 0,1,2 -> train; seq 3,4,5,6 -> holdout (+5000, +3000, -100, -100)
  // In shard 2: seq 0,1,2 -> train; seq 3,4,5 -> holdout (+2000, +500, -100)
  // Global holdout deltas: [+5000, +3000, +2000, +500, -100, -100, -100] -> sum = +10,200
  // Global top-3 positive: [5000, 3000, 2000] = 10,000 -> exTop3Pos MUST be +200!!
  // Global hurt accounts: 3 accounts each paid $100 (10% of $1,000) -> median hurt MUST be ~$100 (10%)!
  const sh1Deltas = ['100', '100', '100', '5000', '3000', '-100', '-100'];
  const sh2Deltas = ['100', '100', '100', '2000', '500', '-100'];
  sh1Deltas.forEach((d) =>
    foldSettleThreeIntoRollup(s1, {
      bucket: 'medium',
      fate: 'mixed',
      discoverySource: 'live_trades',
      fillsTruncated: false,
      evalResult: makeSyntheticEval(d, d === '5000', false),
    }),
  );
  sh2Deltas.forEach((d) =>
    foldSettleThreeIntoRollup(s2, {
      bucket: 'medium',
      fate: 'mixed',
      discoverySource: 'live_trades',
      fillsTruncated: false,
      evalResult: makeSyntheticEval(d, false, false),
    }),
  );

  const merged = mergeSettleThreeRollups([finalizeSettleThreeRollup(s1), finalizeSettleThreeRollup(s2)]);
  assert.equal(merged.zeroTriggerDriftCount, 0);
  const hoArm = merged.holdout.arms.s7_app_propose_stop;
  const sum = summarizeArm(hoArm);
  assert.equal(sum.cautSum, parseDec('10200'));
  assert.equal(sum.cautExTop3Pos, parseDec('200'), 'exact global ex-top-3 positive across shards');
  assert.equal(sum.cautExTop3Abs, parseDec('200'), 'exact global ex-top-3 abs across shards');
  assert.ok(sum.hurtMedUsdCaut >= 95 && sum.hurtMedUsdCaut <= 105, `median hurt USD ~100, got ${sum.hurtMedUsdCaut}`);
  assert.ok(sum.hurtMedPctCaut >= 9 && sum.hurtMedPctCaut <= 11, `median hurt % ~10%, got ${sum.hurtMedPctCaut}`);
  assert.equal(hoArm.ruinCaut.savedFromRuinedSettled, 1, 'counted 1 account saved from ruin');

  const md = renderSettleThreeMarkdown(merged);
  assert.ok(md.includes('UNSEEN HOLDOUT'));
  assert.ok(md.includes('s7_app_propose_stop'));
  assert.ok(md.includes('next_clip_03pct'));
  assert.ok(md.includes('stop_ratchet_fine_6_3'));
});
