/**
 * Proof of the One-Line Replay Ruler on 10 hand-worked planted accounts (brief requirement:
 * "Build the ruler first and prove it: plant ten accounts whose right answer you worked out
 * by hand, and it must get all ten."), plus invariant tests for privacy scrubbing, 100-idea
 * completeness, and priority/silence arbitration.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertAnonymizedForPublicRepo, classifyAccount, randomRowId, shardForAddress } from './classifier.mjs';
import { evaluateGuardianOnAccount } from './guardian.mjs';
import { evaluateMeasurableNonPlanIdeas, HUNDRED_IDEAS } from './ideas100.mjs';
import { computeYourLastYear } from './last-year.mjs';
import { buildMarginTiers, maintenanceMarginOf, parseDec, pickBestCut } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { judgeSentenceVerdict } from './scorer.mjs';
import {
  arbitrateLines,
  evaluateS1Start,
  evaluateS2Before,
  evaluateS3Open,
  evaluateS4Day,
  evaluateS5Loss,
  evaluateS6Win,
  evaluateS7Leave,
} from './sentences.mjs';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 1, 0, 0, 0); // 2026-10-01 00:00:00 UTC

function makeMarketMap() {
  return new Map([
    ['BTC', { coin: 'BTC', maxLeverage: 40, tiers: buildMarginTiers([{ from: '0', maxLeverage: 40 }], 40) }], // 1.25% MM
    ['ETH', { coin: 'ETH', maxLeverage: 25, tiers: buildMarginTiers([{ from: '0', maxLeverage: 25 }], 25) }], // 2.00% MM
    ['SOL', { coin: 'SOL', maxLeverage: 20, tiers: buildMarginTiers([{ from: '0', maxLeverage: 20 }], 20) }], // 2.50% MM
  ]);
}

function fill({ orderId, coin, side, price, size, before = '0', made = null, taker = true, fee = '0', liquidates = false, atMs }) {
  return {
    orderId,
    coin,
    side,
    price: String(price),
    size: String(size),
    before: String(before),
    made: made === null ? null : String(made),
    taker,
    fee: String(fee),
    feeCoin: 'USDC',
    liquidates,
    atMs,
  };
}

function approxUsd(actualDecStr, expectedNum, toleranceUsd = 5) {
  const actual = Number(actualDecStr);
  assert.ok(Math.abs(actual - expectedNum) <= toleranceUsd, `Expected ~$${expectedNum} (±$${toleranceUsd}), got $${actual.toFixed(2)}`);
}

describe('One-Line Replay Ruler — 10 Hand-Worked Planted Accounts', () => {
  const marketMap = makeMarketMap();

  it('Planted #1: Clean disciplined trader — zero false alarms, zero dollar delta', () => {
    // $10,000 equity, tiny 0.05 BTC ($5,000 notional = 0.5x leverage) trades with +$100 / -$80 outcomes, no liquidations, no rescue deposits.
    const fills = [
      fill({ orderId: 'o1', coin: 'BTC', side: 'buy', price: 100000, size: 0.05, before: 0, fee: 2, atMs: T0 }),
      fill({ orderId: 'o2', coin: 'BTC', side: 'sell', price: 102000, size: 0.05, before: 0.05, made: 100, fee: 2, atMs: T0 + 2 * HOUR }),
      fill({ orderId: 'o3', coin: 'BTC', side: 'buy', price: 102000, size: 0.05, before: 0, fee: 2, atMs: T0 + DAY }),
      fill({
        orderId: 'o4',
        coin: 'BTC',
        side: 'sell',
        price: 100400,
        size: 0.05,
        before: 0.05,
        made: -80,
        fee: 2,
        atMs: T0 + DAY + 2 * HOUR,
      }),
      fill({ orderId: 'o5', coin: 'BTC', side: 'buy', price: 100400, size: 0.05, before: 0, fee: 2, atMs: T0 + 2 * DAY }),
      fill({
        orderId: 'o6',
        coin: 'BTC',
        side: 'sell',
        price: 101400,
        size: 0.05,
        before: 0.05,
        made: 50,
        fee: 2,
        atMs: T0 + 2 * DAY + 2 * HOUR,
      }),
    ];
    const candles = normalizeCandles({
      BTC: {
        '1h': [
          [T0, '100000', '102200', '99800', '101000'],
          [T0 + HOUR, '101000', '102100', '100800', '102000'],
          [T0 + DAY, '102000', '102100', '100200', '100500'],
          [T0 + DAY + HOUR, '100500', '100800', '100200', '100400'],
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-1', initialCash: '10000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    const g = evaluateGuardianOnAccount(acct);
    assert.equal(g.guardians.guardian_3pct_third.triggers, 0, 'Guardian must stay silent on 0.5x account');
    assert.equal(g.guardians.guardian_3pct_third.cautiousDelta, '0');
    assert.equal(evaluateS3Open(acct, { dropThreshold: parseDec('0.08') }).spokenCount, 0);
    assert.equal(evaluateS4Day(acct, { limitShare: parseDec('0.10') }).spokenCount, 0);
    assert.equal(evaluateS5Loss(acct).spokenCount, 0);
    assert.equal(evaluateS6Win(acct, { gainThresholdShare: parseDec('0.20') }).spokenCount, 0);
    assert.equal(evaluateS7Leave(acct).spokenCount, 0);
  });

  it('Planted #2: Cross-margin multi-position domino crash + rebound — Guardian trims 1/3, survives liq, beats both Baseline and 100% Plain Stop', () => {
    // Hand math:
    // Initial cash = $1,000.
    // T0: Opens LONG 0.05 BTC @ $100,000 ($5,000 ntl, MM=1.25%=$62.5) AND LONG 50 SOL @ $100 ($5,000 ntl, MM=2.5%=$125).
    // Combined notional = $10,000 (10x cross), initial MM = $187.50, buffer = $812.50 -> ~8.2% correlated drop liquidates BOTH!
    // T0 + 1h bar: BTC drops to $94,000 (-6%), SOL drops to $94 (-6%) -> eq=$400, MM=$176.25 -> liq distance ~2.4%!
    //   - Guardian (3% trigger, 1/3 cut) trims 1/3 of SOL (~16.67 SOL @ ~$94, higher MM rate 2.5% vs BTC 1.25%!) -> realizes -$100 loss + fee,
    //     cuts SOL MM and lowers combined notional to $7,833 -> NEW liq drop moves down past -9.5%!
    //   - Pre-Liq 100% Plain Stop (3% trigger) closes 100% of BOTH BTC and SOL @ -6% -> realizes -$600 loss (equity = ~$400).
    // T0 + 2h: BTC & SOL drop to -8.5% ($91,500 / $91.5) -> Baseline LIQUIDATED (eq wiped to ~$0, loss -$1,000)!
    //   - Guardian's remaining 0.05 BTC + 33.33 SOL has eq = $1,000 - $100 - $425 - $283 = $192 > MM ($135) -> SURVIVES!
    // T0 + 4h..8h: Market bounces back to BTC $101,000, SOL $101!
    //   - Guardian's rescued remainder recovers to ~$1,000 - $100 + $50 + $33 = ~$983 (saves ~$980 vs Baseline AND beats 100% Plain Stop's ~$400 by ~$580!).
    const fills = [
      fill({ orderId: 'o1', coin: 'BTC', side: 'buy', price: 100000, size: 0.05, before: 0, fee: 0, atMs: T0 }),
      fill({ orderId: 'o2', coin: 'SOL', side: 'buy', price: 100, size: 50, before: 0, fee: 0, atMs: T0 + 1000 }),
      // Baseline liquidated at T0 + 2h when both drop -8.5%
      fill({
        orderId: 'o3',
        coin: 'BTC',
        side: 'sell',
        price: 91500,
        size: 0.05,
        before: 0.05,
        made: -425,
        fee: 0,
        liquidates: true,
        atMs: T0 + 2 * HOUR,
      }),
      fill({
        orderId: 'o4',
        coin: 'SOL',
        side: 'sell',
        price: 91.5,
        size: 50,
        before: 50,
        made: -425,
        fee: 0,
        liquidates: true,
        atMs: T0 + 2 * HOUR + 1000,
      }),
    ];
    const candles = normalizeCandles({
      BTC: {
        '1h': [
          [T0, '100000', '100000', '94000', '94000'],
          [T0 + HOUR, '94000', '94200', '91500', '91500'],
          [T0 + 2 * HOUR, '91500', '96000', '91500', '96000'],
          [T0 + 3 * HOUR, '96000', '101000', '96000', '101000'],
          [T0 + 26 * HOUR, '101000', '101000', '101000', '101000'],
        ],
      },
      SOL: {
        '1h': [
          [T0, '100', '100', '94', '94'],
          [T0 + HOUR, '94', '94.2', '91.5', '91.5'],
          [T0 + 2 * HOUR, '91.5', '96', '91.5', '96'],
          [T0 + 3 * HOUR, '96', '101', '96', '101'],
          [T0 + 26 * HOUR, '101', '101', '101', '101'],
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-2', initialCash: '1000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    // Confirm BEST CUT picks SOL (higher MM rate -> bigger liquidation distance relief per dollar cut)
    const cut = pickBestCut(
      [
        { coin: 'BTC', size: parseDec('0.05'), mark: parseDec('94000') },
        { coin: 'SOL', size: parseDec('50'), mark: parseDec('94') },
      ],
      parseDec('400'),
      marketMap,
    );
    assert.equal(cut.coin, 'SOL', 'Best cut must choose SOL over BTC for greater margin relief');

    const g = evaluateGuardianOnAccount(acct);
    const guard = g.guardians.guardian_3pct_third;
    const preLiq = g.plainStops.pre_liq_stop_3pct;

    assert.ok(guard.triggers >= 1, 'Guardian must trigger before liquidation');
    assert.ok(guard.trueLiqRescues >= 1, 'Guardian must record true liquidation rescue');
    // Hand-worked exact check: Baseline ends at $150 ($1000 - $425 - $425).
    // Guardian trims 1/3 SOL @ $94 (-$100), 1/3 SOL @ $91.5 (-$94.44), 1/3 BTC @ $91.5 (-$141.67),
    // survives baseline liq, and remaining 0.0333 BTC + 22.22 SOL rebounds to $101 (+$55.55) -> ~$718.5 - $150 = +$568.5!
    // Pre-Liq 100% Plain Stop closes everything @ $94 (-$600) -> ~$395 - $150 = +$245.
    approxUsd(guard.generousDelta, 568.5, 5);
    assert.ok(Number(guard.cautiousDelta) > 530, `Guardian cautious must save >$530 vs baseline, got $${guard.cautiousDelta}`);
    assert.ok(
      Number(guard.generousDelta) > Number(preLiq.generousDelta) + 300,
      'On wick bounce after liq, Guardian partial trim must beat 100% Plain Stop by >$300',
    );

    // S3_open multi-position ("8% drop would close both trades") must also fire (trims SOL first, then BTC if still within threshold)
    const s3 = evaluateS3Open(acct, { dropThreshold: parseDec('0.10'), multiOnly: true });
    assert.equal(s3.spokenCount, 2);
    assert.ok(Number(s3.generousDelta) > 0, `S3 multi-position cut must save money on domino crash, got ${s3.generousDelta}`);
  });

  it('Planted #3: Near-miss wick bounce — Guardian false trigger HURTS vs baseline, but hurts ~3x less than 100% Plain Stop', () => {
    // Hand math:
    // $1,000 cash. Opens LONG 10 ETH @ $1,000 ($10,000 notional, 10x, MM=2%=$200 -> liq at ~$918.37).
    // T0 + 1h: ETH wicks down to $940 (2.3% from liq -> triggers 3% Guardian & 3% Pre-Liq Stop!), does NOT liquidate baseline!
    // T0 + 3h: ETH rallies to $1,100 -> Baseline closes for +$1,000 (final equity = $2,000).
    // Guardian (1/3 cut at $940): realizes -$200 on 3.333 ETH, remaining 6.667 ETH makes +$666.67 at $1,100 -> net +$466.67 -> HURT by -$533.33 vs baseline!
    // Pre-Liq 100% Plain Stop (at $940): closes all 10 ETH at $940 for -$600 -> HURT by -$1,600 vs baseline (3x worse than Guardian)!
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 1000, size: 10, before: 0, fee: 0, atMs: T0 }),
      fill({ orderId: 'o2', coin: 'ETH', side: 'sell', price: 1100, size: 10, before: 10, made: 1000, fee: 0, atMs: T0 + 3 * HOUR }),
    ];
    const candles = normalizeCandles({
      ETH: {
        '1h': [
          [T0, '1000', '1000', '940', '960'],
          [T0 + HOUR, '960', '1040', '960', '1040'],
          [T0 + 2 * HOUR, '1040', '1100', '1040', '1100'],
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-3', initialCash: '1000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    const g = evaluateGuardianOnAccount(acct);
    const guard = g.guardians.guardian_3pct_third;
    const preLiq = g.plainStops.pre_liq_stop_3pct;

    assert.equal(guard.nearMissTriggers, 1, 'Must classify wick recovery as near-miss false trigger');
    assert.equal(guard.hurtCautious, true, 'Near-miss trim must count as HURT');
    approxUsd(guard.generousDelta, -535, 25);
    approxUsd(preLiq.generousDelta, -1605, 25);
    assert.ok(Number(guard.cautiousDelta) > Number(preLiq.cautiousDelta) + 900, 'Guardian whipsaw cost must be ~1/3 of 100% Plain Stop');
  });

  it('Planted #4: Sudden opening gap straight past liquidation — Guardian cautious MUST fail to rescue (never invent mid-gap fill)', () => {
    // $1,000 cash. Opens LONG 10 ETH @ $1,000 (liq at ~$918).
    // Next hour bar OPENS gapped straight at $850 (below liquidation!) and baseline is liquidated.
    // Cautious Guardian MUST record gapThroughFailure and NOT claim impossible rescue savings!
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 1000, size: 10, before: 0, fee: 0, atMs: T0 }),
      fill({
        orderId: 'o2',
        coin: 'ETH',
        side: 'sell',
        price: 850,
        size: 10,
        before: 10,
        made: -1000,
        fee: 0,
        liquidates: true,
        atMs: T0 + 2 * HOUR,
      }),
    ];
    const candles = normalizeCandles({
      ETH: {
        '1h': [
          [T0 + HOUR, '850', '860', '840', '850'], // Opening gap directly below $918 liq!
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-4', initialCash: '1000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    const g = evaluateGuardianOnAccount(acct);
    const guard = g.guardians.guardian_3pct_third;
    assert.ok(guard.gapThroughFailures >= 1, 'Must explicitly detect opening gap-through failure');
    assert.equal(guard.cautiousDelta, '0', 'Cautious Guardian must NOT invent savings on an unfillable gap-through');
  });

  it('Planted #5: Bad-day tilt spiral — S4 blocks same-day new revenge opens, NEVER blocks existing close, saves exact $900', () => {
    // Hand math:
    // Start equity $3,000. 10% daily limit = $300.
    // 08:00: Opens ETH #1 (morning hold, stays open!)
    // 09:00..10:00: Opens & closes SOL for -$350 (breaches $300 daily limit!)
    // 10:15..11:00: Opens revenge BTC #1 -> loses -$500 (BLOCKED by S4!)
    // 11:15..12:00: Opens revenge BTC #2 -> loses -$400 (BLOCKED by S4!)
    // 13:00: Closes morning ETH #1 for +$200 (MUST NOT BE BLOCKED!)
    // Expected S4 savings: exactly +$900 (the two blocked revenge trades), while morning ETH close still earns +$200!
    // Also check Tilt Tax (opened <= 30m after a loss): both revenge BTC trades opened within 15m of losing closes -> saves $900!
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 2000, size: 1, before: 0, fee: 0, atMs: T0 + 8 * HOUR }),
      fill({ orderId: 'o2', coin: 'SOL', side: 'buy', price: 100, size: 10, before: 0, fee: 0, atMs: T0 + 9 * HOUR }),
      fill({ orderId: 'o3', coin: 'SOL', side: 'sell', price: 65, size: 10, before: 10, made: -350, fee: 0, atMs: T0 + 10 * HOUR }),
      fill({ orderId: 'o4', coin: 'BTC', side: 'buy', price: 100000, size: 0.1, before: 0, fee: 0, atMs: T0 + 10 * HOUR + 15 * 60_000 }),
      fill({ orderId: 'o5', coin: 'BTC', side: 'sell', price: 95000, size: 0.1, before: 0.1, made: -500, fee: 0, atMs: T0 + 11 * HOUR }),
      fill({ orderId: 'o6', coin: 'BTC', side: 'buy', price: 95000, size: 0.1, before: 0, fee: 0, atMs: T0 + 11 * HOUR + 15 * 60_000 }),
      fill({ orderId: 'o7', coin: 'BTC', side: 'sell', price: 91000, size: 0.1, before: 0.1, made: -400, fee: 0, atMs: T0 + 12 * HOUR }),
      fill({ orderId: 'o8', coin: 'ETH', side: 'sell', price: 2200, size: 1, before: 1, made: 200, fee: 0, atMs: T0 + 13 * HOUR }),
    ];
    const acct = reconstructAccount(
      { id: 'planted-5', initialCash: '3000', fills, funding: [], moves: [] },
      { candlesByCoin: new Map(), marketMap },
    );

    const s4 = evaluateS4Day(acct, { limitShare: parseDec('0.10') });
    assert.equal(s4.spokenCount, 1, 'Day limit speaks once when day locks');
    approxUsd(s4.cautiousDelta, 900, 1);
    assert.equal(s4.helpedCautious, true);

    const ideas = evaluateMeasurableNonPlanIdeas(acct);
    approxUsd(ideas.tilt_tax.generousDelta, 900, 1);
  });

  it('Planted #6: Bad-day rebound — S4 skips a +$1,200 winning recovery trade and HONESTLY counts -$1,200 HURT', () => {
    // Start equity $3,000. 10% limit = $300.
    // Loses -$350 in morning, then opens a rebound BTC trade that makes +$1,200.
    // Following S4 misses the +$1,200 rebound -> exact -$1,200 delta, hurtCautious = true!
    const fills = [
      fill({ orderId: 'o1', coin: 'SOL', side: 'buy', price: 100, size: 10, before: 0, fee: 0, atMs: T0 + 9 * HOUR }),
      fill({ orderId: 'o2', coin: 'SOL', side: 'sell', price: 65, size: 10, before: 10, made: -350, fee: 0, atMs: T0 + 10 * HOUR }),
      fill({ orderId: 'o3', coin: 'BTC', side: 'buy', price: 100000, size: 0.1, before: 0, fee: 0, atMs: T0 + 11 * HOUR }),
      fill({ orderId: 'o4', coin: 'BTC', side: 'sell', price: 112000, size: 0.1, before: 0.1, made: 1200, fee: 0, atMs: T0 + 15 * HOUR }),
    ];
    const acct = reconstructAccount(
      { id: 'planted-6', initialCash: '3000', fills, funding: [], moves: [] },
      { candlesByCoin: new Map(), marketMap },
    );

    const s4 = evaluateS4Day(acct, { limitShare: parseDec('0.10') });
    assert.equal(s4.spokenCount, 1);
    approxUsd(s4.cautiousDelta, -1200, 1);
    assert.equal(s4.hurtCautious, true);
  });

  it('Planted #7: Post-loss rescue deposit blown up — S5 intercepts $1,000 deposit and saves exact $900', () => {
    // Start equity $1,000.
    // T0..T0+2h: Loses -$999.50 (trading account at $0.50).
    // T0+4h: Deposits $1,000 rescue money from outside -> baseline has $1,000.50.
    // T0+5h..T0+7h: Trades and loses -$900 -> baseline ends with $100.50.
    // Under S5 ([Leave it]): $1,000 stays safe; trading account has $0.50 (< $1 minimum) so cannot open the -$900 losing trade!
    // Total wealth = $1,000.50 vs baseline $100.50 -> exact +$900 saved!
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 2000, size: 5, before: 0, fee: 0, atMs: T0 }),
      fill({
        orderId: 'o2',
        coin: 'ETH',
        side: 'sell',
        price: 1800.1,
        size: 5,
        before: 5,
        made: -999.5,
        fee: 0,
        liquidates: true,
        atMs: T0 + 2 * HOUR,
      }),
      fill({ orderId: 'o3', coin: 'ETH', side: 'buy', price: 1800, size: 5, before: 0, fee: 0, atMs: T0 + 5 * HOUR }),
      fill({ orderId: 'o4', coin: 'ETH', side: 'sell', price: 1620, size: 5, before: 5, made: -900, fee: 0, atMs: T0 + 7 * HOUR }),
    ];
    const moves = [{ what: 'deposit', coin: 'USDC', amount: '1000', fee: '0', worth: '1000', atMs: T0 + 4 * HOUR }];
    const acct = reconstructAccount(
      { id: 'planted-7', initialCash: '1000', fills, funding: [], moves },
      { candlesByCoin: new Map(), marketMap },
    );

    const s5 = evaluateS5Loss(acct, { windowHours: 24 });
    assert.equal(s5.spokenCount, 1);
    approxUsd(s5.cautiousDelta, 900, 1);
    approxUsd(s5.generousDelta, 900, 1);
    assert.equal(s5.helpedCautious, true);
  });

  it('Planted #8: Profit skim carry-forward trap — S6 moving $300 out causes EARLIER LIQUIDATION under cautious unscaled sizing!', () => {
    // Hand math (adversarial critique #3 proof!):
    // Start $1,000. Trade 1 wins +$900 -> equity = $1,900.
    // S6 speaks and moves $300 (1/3 of $900) to safeVault -> trading cash = $1,600, safeVault = $300.
    // Trade 2: Opens LONG 10 ETH @ $1,000 ($10,000 notional, MM = $200).
    // During Trade 2, ETH dips to $850 (-$1,500 unrealized PnL -> MM at $850 is $170):
    //   - Baseline ($1,900 cash): equity at $850 = $1,900 - $1,500 = $400 > $170 MM -> SURVIVES and closes at $1,040 (+$400 -> final $2,300)!
    //   - Cautious S6 ($1,600 cash, SAME 10 ETH size!): equity at $850 = $1,600 - $1,500 = $100 <= $170 MM -> LIQUIDATED!
    //     Trading cash wiped to $0, keeps only $300 safeVault -> total $300 vs baseline $2,300 -> HURT by -$2,000!!
    //   - Generous S6 (scales Trade 2 down by 1600/1900 = 8.42 ETH): equity at $850 = $1,600 - $1,263 = $337 > $143 MM -> SURVIVES!
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 1000, size: 9, before: 0, fee: 0, atMs: T0 }),
      fill({ orderId: 'o2', coin: 'ETH', side: 'sell', price: 1100, size: 9, before: 9, made: 900, fee: 0, atMs: T0 + 2 * HOUR }),
      fill({ orderId: 'o3', coin: 'ETH', side: 'buy', price: 1000, size: 10, before: 0, fee: 0, atMs: T0 + 4 * HOUR }),
      fill({ orderId: 'o4', coin: 'ETH', side: 'sell', price: 1040, size: 10, before: 10, made: 400, fee: 0, atMs: T0 + 8 * HOUR }),
    ];
    const candles = normalizeCandles({
      ETH: {
        '1h': [
          [T0 + 5 * HOUR, '1000', '1000', '850', '950'],
          [T0 + 6 * HOUR, '950', '1040', '950', '1040'],
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-8', initialCash: '1000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    const s6 = evaluateS6Win(acct, { gainThresholdShare: parseDec('0.20') });
    assert.equal(s6.spokenCount, 1);
    assert.equal(s6.safeVaultUsd, '300');
    assert.equal(s6.earlierLiquidations, 1, 'Carry-forward MUST detect the earlier liquidation caused by removing $300 margin!');
    approxUsd(s6.cautiousDelta, -2000, 1);
    assert.equal(s6.hurtCautious, true);
    // Generous scaled sizing survived the dip and earned +$336.84 + $300 safeVault + $1600 = $2236.84 (~-$63 vs baseline $2300)
    assert.ok(Number(s6.generousDelta) > -100, `Generous scaled sizing should survive dip, got ${s6.generousDelta}`);
  });

  it('Planted #9: Overnight unprotected crash + YOUR LAST YEAR exact non-overlapping split (zero double-counting)', () => {
    // Hand math:
    // $2,000 cash.
    // Trade 1: Opens LONG 10 ETH @ $1,000 ($10,000 ntl, fee $5), goes idle 12h overnight -> crashes to $820, liquidated (-$1,800 price loss, fee $5).
    // Trade 2 (opened 10 min after liquidation loss, with new deposit): loses -$200 price loss + $4 fees ($2 open + $2 close).
    // Total fees = $5 + $5 + $2 + $2 = $14.
    // Total forced close price loss (ex fees) = $1,800.
    // Total right-after-loss price loss (non-liq, ex fees) = $200.
    // Total avoidable = $14 + $1,800 + $200 = $2,014 — ZERO double-counting!
    // Total net result = -$1,800 - $200 - $14 = -$2,014!
    // Overnight S7 leave: arms stop before 12h idle gap (shieldStopAway = 5% or tighter -> exits around $950-$995 instead of $820 -> saves >$1,200!).
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 1000, size: 10, before: 0, fee: 5, atMs: T0 }),
      fill({
        orderId: 'o2',
        coin: 'ETH',
        side: 'sell',
        price: 820,
        size: 10,
        before: 10,
        made: -1800,
        fee: 5,
        liquidates: true,
        atMs: T0 + 12 * HOUR,
      }),
      fill({ orderId: 'o3', coin: 'SOL', side: 'buy', price: 100, size: 10, before: 0, fee: 2, atMs: T0 + 12 * HOUR + 10 * 60_000 }),
      fill({ orderId: 'o4', coin: 'SOL', side: 'sell', price: 80, size: 10, before: 10, made: -200, fee: 2, atMs: T0 + 13 * HOUR }),
    ];
    const moves = [{ what: 'deposit', coin: 'USDC', amount: '500', fee: '0', worth: '500', atMs: T0 + 12 * HOUR + 5 * 60_000 }];
    const candles = normalizeCandles({
      ETH: {
        '1h': [
          [T0 + 2 * HOUR, '1000', '1000', '940', '940'],
          [T0 + 6 * HOUR, '940', '945', '860', '860'],
          [T0 + 10 * HOUR, '860', '865', '820', '820'],
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-9', initialCash: '2000', fills, funding: [], moves },
      { candlesByCoin: candles, marketMap },
    );

    const ly = computeYourLastYear(acct, { nowMs: T0 + 20 * DAY });
    assert.equal(ly.fees, '14');
    assert.equal(ly.forcedCloses, '1800');
    assert.equal(ly.afterLoss, '200');
    assert.equal(ly.avoidableTotal, '2014');
    assert.equal(ly.netResult, '-2014');
    assert.match(ly.sentence, /\$14 in fees, \$1,800 in forced closes, and \$200 in trades right after a loss/);

    const s7 = evaluateS7Leave(acct, { idleHours: 6, stopDist: parseDec('0.05') });
    assert.equal(s7.spokenProvablyUnprotected, 1);
    assert.ok(Number(s7.generousDelta) > 1200, `Overnight stop must save >$1,200 vs -$1,800 crash, got ${s7.generousDelta}`);
  });

  it('Planted #10: Unknown is NOT a success (S1 bills unobservable) + HFT bot cleanly excluded', () => {
    // Subcase A: S1_start MUST return outcome === 'unknown' (never counted as helped/stays!)
    const simpleFills = [
      fill({ orderId: 'o1', coin: 'BTC', side: 'buy', price: 100000, size: 0.1, before: 0, fee: 1, atMs: T0 }),
      fill({ orderId: 'o2', coin: 'BTC', side: 'sell', price: 95000, size: 0.1, before: 0.1, made: -500, fee: 1, atMs: T0 + HOUR }),
    ];
    const acct = reconstructAccount(
      { id: 'planted-10a', initialCash: '2000', fills: simpleFills, fillsFromMs: T0 - 1000 },
      { candlesByCoin: new Map(), marketMap },
    );
    const s1 = evaluateS1Start(acct);
    assert.equal(s1.outcome, 'unknown', 'S1 must report unknown because real bills are unobservable');
    assert.equal(acct.fillsTruncated, true);

    const verdict = judgeSentenceVerdict(
      { accounts: 100, unknownCount: 100, medianFiresPerOrder: 0.01, helpedCautious: 0, hurtCautious: 0, cautiousTotalBig: 0n },
      { isPrimaryUnknown: true },
    );
    assert.notEqual(verdict.verdict, 'stays', 'An unknown must NEVER receive verdict "stays"');

    // Subcase B: High-frequency market-maker bot (120 distinct maker orders in 2 hours, 1s gaps, alternating sides)
    const botFills = [];
    for (let k = 0; k < 120; k += 1) {
      botFills.push({
        orderId: `bot_${k}`,
        coin: 'BTC',
        side: k % 2 === 0 ? 'buy' : 'sell',
        price: parseDec('100000'),
        size: parseDec('0.01'),
        before: parseDec(k % 2 === 0 ? '0' : '0.01'),
        made: parseDec('0'),
        taker: false,
        fee: parseDec('0'),
        feeCoin: 'USDC',
        liquidates: false,
        atMs: T0 + k * 2000,
      });
    }
    const cls = classifyAccount({ fills: botFills, nowMs: T0 + DAY });
    assert.equal(cls.kind, 'bot', 'Automated market maker must be excluded as bot');
    assert.ok(cls.reasons.length >= 2);
  });

  it('Invariants: 100 ideas catalog is complete, arbiter respects priority & 3-ignore silence, privacy guard blocks any 0x address', () => {
    assert.equal(HUNDRED_IDEAS.length, 100, 'Must catalog all 100 ideas from ideas.html');
    const uniqueIds = new Set(HUNDRED_IDEAS.map((i) => i.id));
    assert.equal(uniqueIds.size, 100, 'All 100 idea IDs must be unique');

    // Priority arbitration: forced close (S3_open) beats day limit (S4_day) and cannot be silenced even after 3 ignores
    const winner = arbitrateLines(
      [
        { id: 'S6_win', moment: 'win', words: 'win', button: 'Move', stake: '300', until: null },
        { id: 'S4_day', moment: 'day', words: 'day', button: 'OK', stake: '500', until: null },
        { id: 'S3_open', moment: 'open', words: 'close', button: 'Sell', stake: '100', until: null },
      ],
      { S3_open: 5, S4_day: 3 },
    );
    assert.equal(winner.id, 'S3_open', 'Forced close must win priority and ignore 3-ignore silence');

    const silenced = arbitrateLines([{ id: 'S6_win', moment: 'win', words: 'win', button: 'Move', stake: '300', until: null }], {
      S6_win: 3,
    });
    assert.equal(silenced, null, 'Non-forced-close line must go quiet after 3 ignores');

    // Maintenance margin check against Hyperliquid 40x tier ($100,000 notional -> 1.25% = $1,250)
    const btcTiers = marketMap.get('BTC').tiers;
    assert.equal(maintenanceMarginOf(btcTiers, parseDec('100000')), parseDec('1250'));

    // Privacy guard must refuse raw addresses and tx hashes
    assert.throws(
      () => assertAnonymizedForPublicRepo({ text: 'Account 0x1234567890abcdef1234567890abcdef12345678 lost $500' }),
      /privacy violation/i,
    );
    assert.throws(() => assertAnonymizedForPublicRepo({ hash: '0x' + 'a'.repeat(64) }), /privacy violation/i);
    assert.doesNotThrow(() => assertAnonymizedForPublicRepo({ id: 'acct_deadbeef1234', sentence: 'Lost $500.' }));
  });

  it('Your Last Year page audit: distinguishes steady usual loss exit ("One Night") + 1m return-to-price from erratic exits', () => {
    const fills = [];
    for (let k = 0; k < 10; k += 1) {
      const t = T0 + k * DAY;
      fills.push(
        fill({ orderId: `s${k}a`, coin: 'SOL', side: 'buy', price: 100, size: 10, before: 0, fee: 0.45, taker: true, atMs: t }),
        fill({
          orderId: `s${k}b`,
          coin: 'SOL',
          side: 'sell',
          price: 98,
          size: 10,
          before: 10,
          made: -20,
          fee: 0.45,
          taker: true,
          atMs: t + HOUR,
        }),
      );
    }
    const blowupT = T0 + 12 * DAY;
    fills.push(
      fill({ orderId: 'b1', coin: 'SOL', side: 'buy', price: 100, size: 10, before: 0, fee: 0.45, taker: true, atMs: blowupT }),
      fill({
        orderId: 'b2',
        coin: 'SOL',
        side: 'sell',
        price: 88,
        size: 10,
        before: 10,
        made: -120,
        fee: 0.45,
        taker: true,
        atMs: blowupT + 3 * HOUR,
      }),
    );
    const candles = normalizeCandles({
      SOL: {
        '1m': [
          [blowupT, '100', '100.2', '99.9', '100'],
          [blowupT + 60_000, '100', '100.1', '99.5', '99.8'],
        ],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-yly', initialCash: '5000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );
    const ly = computeYourLastYear(acct, { nowMs: T0 + 14 * DAY });
    const audit = ly.pageAudit;
    assert.equal(audit.losingCount, 11);
    assert.equal(audit.bodyClusterUsualExists, true);
    assert.equal(audit.steadyAcrossHalves, true);
    assert.equal(audit.pageBucket, 'honest_usual_exit_story');
    approxUsd(audit.lossPastUsual15xUsd, 100, 2);
    assert.equal(audit.takerOrdersWith1m, 1);
    assert.equal(audit.takerReturned1mStrict, 1);
  });

  it('Planted #11: Added-to open position + candle-marked open coin + flip-while-open produce exact zero delta when nothing triggers', () => {
    // Regression for CI review finding #1:
    //   - Buy 1 ETH @ $100, add 1 ETH @ $120 (avg entry = $110), still open while candle marks ETH to $130!
    //   - Buy 0.01 BTC @ $100,000, still open while candle marks BTC to $101,000!
    //   - Buy 2 SOL @ $100, flip to -1 SOL @ $105 (closes 2 for +$10, opens -1 @ $105, $1.50 fee), candle marks SOL to $104!
    // With $50,000 cash, ZERO strategies trigger. Every strategy's cautious & generous delta MUST be exact '0'!
    const fills = [
      fill({ orderId: 'o1', coin: 'ETH', side: 'buy', price: 100, size: 1, before: 0, fee: 0.05, atMs: T0 }),
      fill({ orderId: 'o2', coin: 'BTC', side: 'buy', price: 100000, size: 0.01, before: 0, fee: 0.5, atMs: T0 + 10 * 60_000 }),
      fill({ orderId: 'o3', coin: 'ETH', side: 'buy', price: 120, size: 1, before: 1, fee: 0.06, atMs: T0 + HOUR }),
      fill({ orderId: 'o4', coin: 'SOL', side: 'buy', price: 100, size: 2, before: 0, fee: 0.1, atMs: T0 + 2 * HOUR }),
      fill({ orderId: 'o5', coin: 'SOL', side: 'sell', price: 105, size: 3, before: 2, made: 10, fee: 1.5, atMs: T0 + 3 * HOUR }),
    ];
    const candles = normalizeCandles({
      ETH: {
        '1h': [
          [T0 + 2 * HOUR, '120', '125', '119', '124'],
          [T0 + 3 * HOUR, '124', '131', '124', '130'],
        ],
      },
      BTC: {
        '1h': [
          [T0 + 2 * HOUR, '100000', '100600', '99900', '100500'],
          [T0 + 3 * HOUR, '100500', '101200', '100400', '101000'],
        ],
      },
      SOL: {
        '1h': [[T0 + 3 * HOUR, '105', '106', '103', '104']],
      },
    });
    const acct = reconstructAccount(
      { id: 'planted-11', initialCash: '50000', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    const g = evaluateGuardianOnAccount(acct);
    assert.equal(g.guardians.guardian_3pct_third.triggers, 0);
    assert.equal(g.guardians.guardian_3pct_third.cautiousDelta, '0');
    assert.equal(g.guardians.guardian_3pct_third.generousDelta, '0');
    assert.equal(g.plainStops.pre_liq_stop_3pct.cautiousDelta, '0');
    assert.equal(g.plainStops.pre_liq_stop_3pct.generousDelta, '0');

    const s2 = evaluateS2Before(acct, {
      mode: 'high_risk_only',
      maxRiskEquityShare: parseDec('0.10'),
      stopDist: parseDec('0.05'),
      leverageTrigger: parseDec('5'),
    });
    assert.equal(s2.spokenCount, 0);
    assert.equal(s2.cautiousDelta, '0');
    assert.equal(s2.generousDelta, '0');

    const s3All = evaluateS3Open(acct, { dropThreshold: parseDec('0.08'), multiOnly: false });
    const s3Multi = evaluateS3Open(acct, { dropThreshold: parseDec('0.08'), multiOnly: true });
    assert.equal(s3All.cautiousDelta, '0');
    assert.equal(s3Multi.cautiousDelta, '0');

    const s4 = evaluateS4Day(acct, { limitShare: parseDec('0.10') });
    assert.equal(s4.spokenCount, 0);
    assert.equal(s4.cautiousDelta, '0');

    const s5 = evaluateS5Loss(acct, { windowHours: 24 });
    assert.equal(s5.spokenCount, 0);
    assert.equal(s5.cautiousDelta, '0');

    const s6 = evaluateS6Win(acct, { gainThresholdShare: parseDec('0.20') });
    assert.equal(s6.spokenCount, 0);
    assert.equal(s6.cautiousDelta, '0');
    assert.equal(s6.generousDelta, '0');

    const s7 = evaluateS7Leave(acct, { idleHours: 6, stopDist: parseDec('0.05') });
    assert.equal(s7.spokenCount, 0);
    assert.equal(s7.cautiousDelta, '0');

    // Privacy invariant: randomRowId is non-deterministic/irreversible and shardForAddress partitions disjointly
    const idA = randomRowId();
    const idB = randomRowId();
    assert.match(idA, /^row_[0-9a-f]{24}$/);
    assert.notEqual(idA, idB);
    const owner1 = shardForAddress('0x1234567890abcdef1234567890abcdef12345678', 20);
    const owner2 = shardForAddress('0x1234567890ABCDEF1234567890ABCDEF12345678', 20);
    assert.equal(owner1, owner2);
    assert.ok(owner1 >= 1 && owner1 <= 20);
  });

  it('Planted #12: Pre-held clipped-open position + 00:00 UTC daily funding rollups produce exact zero delta when untouched, and skip attributed funding when blocked', () => {
    // Regression for CI review findings on pre-held clipped opens and daily-aggregated 00:00 UTC funding:
    //   1. Pre-held long 10 ETH from $1,000 before history starts; first visible fill sells 1 ETH @ $2,000 (made=$1,000), 9 ETH still open @ $2,000!
    //      Funding row for ETH arrives at T0 + 1h (BEFORE its first visible fill at T0 + 8h).
    //   2. Daily-aggregated SOL funding row stamped T0 (00:00 UTC, samples=14, amount=-$3), BEFORE SOL opens at T0 + 10h and closes at T0 + 18h!
    //   3. Orphan funding row on DOGE (-$2) with zero fills in the visible window.
    // Part A: With $100,000 cash, ZERO strategies trigger -> EVERY strategy MUST produce exact '0' delta!
    const fillsA = [
      fill({
        orderId: 'eth_part',
        coin: 'ETH',
        side: 'sell',
        price: 2000,
        size: 1,
        before: 10,
        made: 1000,
        fee: 0,
        atMs: T0 + 8 * HOUR,
      }),
      fill({ orderId: 'sol_open', coin: 'SOL', side: 'buy', price: 100, size: 1, before: 0, fee: 0, atMs: T0 + 10 * HOUR }),
      fill({ orderId: 'sol_close', coin: 'SOL', side: 'sell', price: 102, size: 1, before: 1, made: 2, fee: 0, atMs: T0 + 18 * HOUR }),
    ];
    const fundingA = [
      { coin: 'SOL', size: '1', rate: '-0.0001', amount: '-3', atMs: T0, samples: 14 }, // 00:00 UTC daily rollup BEFORE 10:00 open!
      { coin: 'ETH', size: '10', rate: '-0.0001', amount: '-5', atMs: T0 + HOUR, samples: 1 }, // BEFORE first visible ETH fill!
      { coin: 'DOGE', size: '100', rate: '-0.0001', amount: '-2', atMs: T0 + 12 * HOUR, samples: 1 }, // Zero fills in window!
    ];
    const acctA = reconstructAccount(
      { id: 'planted-12a', initialCash: '100000', fills: fillsA, funding: fundingA, moves: [] },
      { candlesByCoin: new Map(), marketMap },
    );

    // Pre-held ETH entry must be inferred as exact $1,000
    assert.equal(acctA.initialOpenPositions.length, 1);
    assert.equal(acctA.initialOpenPositions[0].coin, 'ETH');
    assert.equal(acctA.initialOpenPositions[0].entry, parseDec('1000'));

    const g = evaluateGuardianOnAccount(acctA);
    assert.equal(g.guardians.guardian_3pct_third.cautiousDelta, '0');
    assert.equal(g.guardians.guardian_3pct_third.generousDelta, '0');
    assert.equal(g.plainStops.pre_liq_stop_3pct.cautiousDelta, '0');
    assert.equal(g.plainStops.pre_liq_stop_3pct.generousDelta, '0');

    const s2 = evaluateS2Before(acctA, {
      mode: 'high_risk_only',
      maxRiskEquityShare: parseDec('0.10'),
      stopDist: parseDec('0.05'),
      leverageTrigger: parseDec('5'),
    });
    assert.equal(s2.cautiousDelta, '0');
    assert.equal(s2.generousDelta, '0');

    assert.equal(evaluateS3Open(acctA, { dropThreshold: parseDec('0.08'), multiOnly: false }).cautiousDelta, '0');
    assert.equal(evaluateS3Open(acctA, { dropThreshold: parseDec('0.08'), multiOnly: true }).cautiousDelta, '0');
    assert.equal(evaluateS4Day(acctA, { limitShare: parseDec('0.10') }).cautiousDelta, '0');
    assert.equal(evaluateS5Loss(acctA, { windowHours: 24 }).cautiousDelta, '0');
    assert.equal(evaluateS6Win(acctA, { gainThresholdShare: parseDec('0.20') }).cautiousDelta, '0');
    assert.equal(evaluateS6Win(acctA, { gainThresholdShare: parseDec('0.20') }).generousDelta, '0');
    assert.equal(evaluateS7Leave(acctA, { idleHours: 6, stopDist: parseDec('0.05') }).cautiousDelta, '0');

    // Part B: When S4_day DOES block the 10:00 UTC SOL revenge trade (after a -$350 morning loss on $3,000 equity),
    // the attributed 00:00 UTC SOL daily funding (-$3) is ALSO skipped -> saves exact $50 trade loss + $3 funding = $53!
    const fillsB = [
      fill({ orderId: 'm1', coin: 'ETH', side: 'buy', price: 1000, size: 1, before: 0, fee: 0, atMs: T0 + 2 * HOUR }),
      fill({ orderId: 'm2', coin: 'ETH', side: 'sell', price: 650, size: 1, before: 1, made: -350, fee: 0, atMs: T0 + 3 * HOUR }),
      fill({ orderId: 'r1', coin: 'SOL', side: 'buy', price: 100, size: 10, before: 0, fee: 0, atMs: T0 + 10 * HOUR }),
      fill({ orderId: 'r2', coin: 'SOL', side: 'sell', price: 95, size: 10, before: 10, made: -50, fee: 0, atMs: T0 + 12 * HOUR }),
    ];
    const fundingB = [{ coin: 'SOL', size: '10', rate: '-0.0003', amount: '-3', atMs: T0, samples: 12 }];
    const acctB = reconstructAccount(
      { id: 'planted-12b', initialCash: '3000', fills: fillsB, funding: fundingB, moves: [] },
      { candlesByCoin: new Map(), marketMap },
    );
    const s4Blocked = evaluateS4Day(acctB, { limitShare: parseDec('0.10') });
    assert.equal(s4Blocked.spokenCount, 1);
    assert.equal(
      s4Blocked.cautiousDelta,
      '53',
      'Blocking the 10:00 SOL trade must skip both -$50 trade loss and -$3 attributed daily funding',
    );
  });

  it('Planted #13: Under-anchored micro account (negative baseline equity) + reverse-ordered same-ms fills produce exact zero delta when nothing triggers', () => {
    // Regression for real-data Stage 1 findings:
    //   - Micro account whose approximate initialCash ($5) goes deeply negative (-$495) without baseline liquidation
    //   - Two fills in the EXACT SAME millisecond stored in reverse order (`before=1` listed before `before=0`)
    //   - Strategy NEVER triggers -> EVERY strategy MUST have exact '0' cautious & generous delta (zero phantom drift!)
    const fills = [
      fill({ orderId: 'm1', coin: 'ETH', side: 'buy', price: 2000, size: 1, before: 1, fee: 0.5, atMs: T0 }),
      fill({ orderId: 'm1', coin: 'ETH', side: 'buy', price: 2000, size: 1, before: 0, fee: 0.5, atMs: T0 }),
      fill({ orderId: 'm2', coin: 'ETH', side: 'sell', price: 1750, size: 2, before: 2, made: -500, fee: 1, atMs: T0 + 2 * HOUR }),
      fill({ orderId: 'm3', coin: 'SOL', side: 'buy', price: 100, size: 0.1, before: 0, fee: 0.01, atMs: T0 + 3 * HOUR }),
      fill({ orderId: 'm4', coin: 'SOL', side: 'sell', price: 101, size: 0.1, before: 0.1, made: 0.1, fee: 0.01, atMs: T0 + 4 * HOUR }),
    ];
    const candles = normalizeCandles({
      ETH: { '1h': [[T0 + HOUR, '1900', '1950', '1700', '1750']] },
      SOL: { '1h': [[T0 + 3 * HOUR, '100', '102', '99', '101']] },
    });
    const acct = reconstructAccount(
      { id: 'planted-13', initialCash: '5', fills, funding: [], moves: [] },
      { candlesByCoin: candles, marketMap },
    );

    assert.equal(acct.fills[0].before, 0n);
    assert.equal(acct.fills[1].before, parseDec('1'));

    const g = evaluateGuardianOnAccount(acct);
    for (const v of Object.values(g.guardians)) {
      if (v.triggers === 0) {
        assert.equal(v.cautiousDelta, '0', `${v.id} zero-trigger cautious drift`);
        assert.equal(v.generousDelta, '0', `${v.id} zero-trigger generous drift`);
      }
    }
    for (const v of Object.values(g.plainStops)) {
      if (v.triggers === 0) {
        assert.equal(v.cautiousDelta, '0', `${v.id} zero-trigger cautious drift`);
        assert.equal(v.generousDelta, '0', `${v.id} zero-trigger generous drift`);
      }
    }

    const s5 = evaluateS5Loss(acct, { windowHours: 24 });
    assert.equal(s5.spokenCount, 0);
    assert.equal(s5.cautiousDelta, '0', 'S5_loss must have exact zero delta when no deposit was intercepted');
    assert.equal(s5.generousDelta, '0');

    const s6 = evaluateS6Win(acct, { gainThresholdShare: parseDec('0.20') });
    assert.equal(s6.spokenCount, 0);
    assert.equal(s6.cautiousDelta, '0', 'S6_win must have exact zero delta when no profit was skimmed');
    assert.equal(s6.generousDelta, '0');

    const s7 = evaluateS7Leave(acct, { idleHours: 6, stopDist: parseDec('0.05') });
    assert.equal(s7.spokenCount, 0);
    assert.equal(s7.cautiousDelta, '0', 'S7_leave must have exact zero delta when no overnight stop armed');
    assert.equal(s7.generousDelta, '0');
  });
});
