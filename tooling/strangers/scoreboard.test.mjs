// Self-verification of the strangers scoreboard using deliberately planted faults.
// Proves every detector (hesitation, wrong press, misread sentence, wait stall,
// stuck blocker, Windows layout/keyboard fault, and all 5 hard invariants) fires
// when a fault is planted and goes green only when the fault is removed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HALF_CENT_UNITS, formatMoneyUnits, parseMoneyUnits, verifyExactAmounts } from './money-units.mjs';
import { STRANGERS_ROSTER } from './personas.mjs';
import { assertTapeCleanForPublicGit, detectLeaks, scrubValue } from './scrub.mjs';
import { gradeStrangerRun, recordRunToLedger, renderScoreboardMarkdown, summarizeScoreboard } from './scoreboard.mjs';
import { computeRelativePrice } from './windows-replay.mjs';
import { dayLinesPace } from '../scripts/local-test-listings.mjs';
import { testRealMarket } from '../scripts/local-test-real-market.mjs';

function cleanRun(id, overrides = {}) {
  return {
    id,
    runKey: `stranger-${id}`,
    persona: `persona-${id}`,
    wave: 1,
    difficulty: 'core',
    buildSha: '68c6df1a76',
    recordedAt: '2026-12-25T11:00:00.000Z',
    goal: 'Sign in, open a Bitcoin trade with a stop-loss, close it, and withdraw $25.',
    stages: {
      signIn: { ok: true, durationMs: 4200, stuck: false },
      tradeWithStop: { ok: true, durationMs: 9100, stuck: false },
      closeTrade: { ok: true, durationMs: 3800, stuck: false },
      withdraw: { ok: true, durationMs: 6500, stuck: false },
    },
    hesitations: [],
    wrongPresses: [],
    misreadSentences: [],
    waits: [
      { step: 2, stage: 'signIn', reason: 'session refresh', ms: 600 },
      { step: 6, stage: 'tradeWithStop', reason: 'order receipt', ms: 900 },
    ],
    stuckEvents: [],
    windows: {
      verifiedOnRealWindows: true,
      runnerOs: 'Windows',
      chromeVersion: '132.0.0.0',
      viewport: { width: 1536, height: 730 },
      deviceScaleFactor: 1.25,
      locale: 'en-US',
      overflowPx: 0,
      scrollbarCollisions: [],
      clippedControls: [],
      fontFallbacks: [],
      keyboardMismatches: [],
      consoleErrors: [],
      pageErrors: [],
      replayDivergences: [],
    },
    invariants: {
      amountChecks: [
        { label: 'equity_before', shown: '$10,000.00', expected: '10000' },
        { label: 'stop_price', shown: '58000', expected: '58000' },
        { label: 'withdraw_arrived', shown: '$23.75', expected: '23.75' },
      ],
      entryOrderCount: 1,
      foreignIdentifiers: ['other-user-handle-999', '0x1111111111111111111111111111111111111111'],
      observedText: 'Trading account ready. Available $9,975.00.',
      secretValues: ['TEST-secret-password-9a'],
      tapePayload: '{"steps":[{"action":"click","text":"Review"}]}',
      moneyMode: 'test',
      venueId: 'intafaced-practice',
      contactedHosts: ['127.0.0.1:6210', 'localhost:6210'],
    },
    ...overrides,
  };
}

describe('money-units exact decimal arithmetic', () => {
  it('parses and compares exact decimal strings without JS floats', () => {
    assert.equal(formatMoneyUnits(parseMoneyUnits('$10,000.25')), '10000.25');
    assert.equal(formatMoneyUnits(parseMoneyUnits('−$0.41')), '-0.41');
    assert.equal(parseMoneyUnits('not-a-number'), null);
    const exact = verifyExactAmounts([{ label: 'pnl', shown: '-0.41', expected: '-0.410000' }]);
    assert.equal(exact.ok, true);
    const rounded = verifyExactAmounts([{ label: 'display', shown: '$49.32', expected: '49.324', toleranceUnits: HALF_CENT_UNITS }]);
    assert.equal(rounded.ok, true);
  });
});

describe('planted-fault scoreboard verification', () => {
  it('catches every planted friction metric: hesitation, wrong press, misread sentence, wait stall, and stuck blocker', () => {
    const planted = gradeStrangerRun(
      cleanRun(1, {
        hesitations: [
          { step: 3, stage: 'tradeWithStop', durationMs: 4200, reason: 'Unclear where stop-loss toggle lives', picture: 'step-03.png' },
        ],
        wrongPresses: [
          {
            step: 4,
            stage: 'tradeWithStop',
            target: 'Buy coin',
            expected: 'futures order',
            actual: 'switched to spot',
            picture: 'step-04.png',
          },
        ],
        misreadSentences: [
          {
            step: 5,
            stage: 'withdraw',
            screenText: 'Move to your wallet',
            understoodAs: 'deposit into trading',
            actualMeaning: 'withdraw out of trading',
            picture: 'step-05.png',
          },
        ],
        waits: [{ step: 6, stage: 'closeTrade', reason: 'planted 4.5s close stall', ms: 4500 }],
        stuckEvents: [
          {
            step: 7,
            stage: 'withdraw',
            firstFiveMinutes: true,
            severity: 'critical',
            reason: 'Planted clipped Hold button on 125% Windows',
            picture: 'step-07.png',
          },
        ],
      }),
    );

    assert.equal(planted.counts.hesitations, 1);
    assert.equal(planted.counts.wrongPresses, 1);
    assert.equal(planted.counts.misreadSentences, 1);
    assert.equal(planted.counts.waitSeconds, 4.5);
    assert.equal(planted.counts.stuckEvents, 1);
    assert.equal(planted.cleanPass, false);
    assert.equal(planted.cleanOnRealWindows, false);
  });

  it('catches every planted hard invariant violation (exact amounts, duplicate order, cross-user data, key leak, real money)', () => {
    // 1. Planted off-by-one-cent amount mismatch
    const badAmount = gradeStrangerRun(
      cleanRun(2, {
        invariants: {
          ...cleanRun(2).invariants,
          amountChecks: [{ label: 'withdraw_arrived', shown: '$23.74', expected: '23.75' }],
        },
      }),
    );
    assert.equal(badAmount.invariants.exactAmounts.ok, false);
    assert.equal(badAmount.invariants.ok, false);
    assert.equal(badAmount.cleanPass, false);

    // 2. Planted duplicate order (impatient double-click sent 2 entries)
    const dupOrder = gradeStrangerRun(
      cleanRun(3, {
        invariants: { ...cleanRun(3).invariants, entryOrderCount: 2 },
      }),
    );
    assert.equal(dupOrder.invariants.noOrderTwice.ok, false);
    assert.equal(dupOrder.cleanPass, false);

    // 3. Planted cross-user data leak
    const crossUser = gradeStrangerRun(
      cleanRun(4, {
        invariants: {
          ...cleanRun(4).invariants,
          observedText: 'Welcome back other-user-handle-999!',
        },
      }),
    );
    assert.equal(crossUser.invariants.noCrossUserData.ok, false);
    assert.equal(crossUser.cleanPass, false);

    // 4. Planted private key leak in tape
    const keyLeak = gradeStrangerRun(
      cleanRun(5, {
        invariants: {
          ...cleanRun(5).invariants,
          tapePayload: '{"key":"0x' + 'ab'.repeat(32) + '"}',
        },
      }),
    );
    assert.equal(keyLeak.invariants.noKeyLeaks.ok, false);
    assert.equal(keyLeak.cleanPass, false);

    // 5. Planted external real-money venue host (anything outside loopback / beta test allowlist)
    const realMoney = gradeStrangerRun(
      cleanRun(6, {
        invariants: {
          ...cleanRun(6).invariants,
          contactedHosts: ['api.real-exchange.example'],
        },
      }),
    );
    assert.equal(realMoney.invariants.noRealMoney.ok, false);
    assert.equal(realMoney.cleanPass, false);
  });

  it('catches planted Real Windows Chrome scrollbar/clipping/keyboard faults even when stages pass', () => {
    const winClip = gradeStrangerRun(
      cleanRun(7, {
        windows: {
          ...cleanRun(7).windows,
          clippedControls: ['button.cta "Review" cut off by 17px Windows scrollbar'],
          keyboardMismatches: ['German comma "0,01" rejected by decimal input'],
        },
      }),
    );
    assert.equal(winClip.counts.windowsFaults, 2);
    assert.equal(winClip.cleanPass, false);
    assert.equal(winClip.cleanOnRealWindows, false);
  });

  it('requires real Windows verification and 10 consecutive clean runs at the tail to mark goalMet', () => {
    const linuxRun = cleanRun(1, { windows: { verifiedOnRealWindows: false, runnerOs: 'linux' } });
    assert.equal(gradeStrangerRun(linuxRun).cleanPass, true);
    assert.equal(gradeStrangerRun(linuxRun).cleanOnRealWindows, false);

    const ninetyNine = Array.from({ length: 99 }, (_, i) => cleanRun(i + 1));
    assert.equal(summarizeScoreboard(ninetyNine).goalMet, false);

    // 100 runs with a fault at #95 breaks the last-10 streak
    const brokenTail = Array.from({ length: 100 }, (_, i) =>
      i === 94 ? cleanRun(i + 1, { stuckEvents: [{ step: 4, stage: 'closeTrade', reason: 'planted stall' }] }) : cleanRun(i + 1),
    );
    const brokenBoard = summarizeScoreboard(brokenTail);
    assert.equal(brokenBoard.streaks.realWindowsClean, 5);
    assert.equal(brokenBoard.goalMet, false);
    assert.ok(brokenBoard.worstFindings.length > 0);

    // Removing the fault gives 100/100 and last 10 clean on Real Windows
    const allClean = Array.from({ length: 100 }, (_, i) => cleanRun(i + 1));
    const cleanBoard = summarizeScoreboard(allClean);
    assert.equal(cleanBoard.totals.strangers, 100);
    assert.equal(cleanBoard.streaks.realWindowsClean, 100);
    assert.equal(cleanBoard.goalMet, true);
    assert.match(renderScoreboardMarkdown(cleanBoard), /100 \/ 100/);
  });

  it('scrubs secrets and refuses public tapes containing emails, addresses, or keys', () => {
    const dirty = {
      email: 'zenyoda123.stranger1@local-test.invalid',
      password: 'TEST-mysecret12345-9a',
      addr: '0x1234567890abcdef1234567890abcdef12345678',
      key: '0x' + 'cd'.repeat(32),
      action: 'click Review',
    };
    assert.equal(assertTapeCleanForPublicGit(dirty).ok, false);
    assert.ok(detectLeaks(dirty).length >= 2);

    const clean = scrubValue(dirty, [dirty.password]);
    assert.equal(assertTapeCleanForPublicGit(clean).ok, true);
    assert.equal(clean.action, 'click Review');
  });

  it('persists and upgrades ledger entries by runKey and provides 100 distinct personas', () => {
    assert.equal(STRANGERS_ROSTER.length, 100);
    assert.equal(new Set(STRANGERS_ROSTER.map((p) => p.slug)).size, 100);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'strangers-board-'));
    try {
      recordRunToLedger(tmp, cleanRun(1, { windows: { verifiedOnRealWindows: false, runnerOs: 'linux' } }));
      const upgraded = recordRunToLedger(tmp, cleanRun(1, { windows: { verifiedOnRealWindows: true, runnerOs: 'Windows' } }));
      assert.equal(upgraded.totals.strangers, 1);
      assert.equal(upgraded.totals.realWindowsVerified, 1);
      assert.equal(upgraded.totals.linuxOnly, 0);
      assert.ok(fs.existsSync(path.join(tmp, 'scoreboard.md')));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('computes screen-relative stop prices with exact bigint math and German decimal commas', () => {
    assert.equal(computeRelativePrice('3,000.0', 205, { decimals: 2, decimalComma: true }), '3061,50');
    assert.equal(computeRelativePrice('3,000.0', 205, { decimals: 1, decimalComma: true }), '3061,5');
    assert.equal(computeRelativePrice('1,580.0', 205, { decimals: 2, decimalComma: true }), '1612,39');
    assert.equal(computeRelativePrice('60,000', -200, { decimals: 0, decimalComma: false }), '58800');
    assert.equal(computeRelativePrice('not-a-price', 200), null);
  });

  it('gives practice-test distinct seed histories, >=$1M 24h volume, and 1s day-lines pace while keeping live practice at 5s', async () => {
    assert.equal(dayLinesPace({ LOCAL_STACK_USER_VENUE: 'practice-test' }).TRADE_VENUE_DAY_LINES_PACE_MS, '1000');
    assert.equal(dayLinesPace({ LOCAL_STACK_USER_VENUE: 'practice' }).TRADE_VENUE_DAY_LINES_PACE_MS, '5000');

    const nowMs = Date.UTC(2026, 11, 26, 0, 0, 0);
    const market = testRealMarket({ now: () => nowMs });
    try {
      const metaRes = await market.reader.fetch('http://local', { body: JSON.stringify({ type: 'metaAndAssetCtxs', dex: '' }) });
      const [meta, ctxs] = JSON.parse(await metaRes.text());
      const byName = new Map(meta.universe.map((u, i) => [u.name, ctxs[i]]));
      for (const coin of ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB']) {
        assert.ok(Number(byName.get(coin).dayNtlVlm) >= 1_000_000, `${coin} passes $1M volume floor`);
      }
      assert.notEqual(
        Number(byName.get('BTC').prevDayPx) / Number(byName.get('BTC').markPx),
        Number(byName.get('ETH').prevDayPx) / Number(byName.get('ETH').markPx),
      );

      const loadCloses = async (coin) => {
        const res = await market.reader.fetch('http://local', {
          body: JSON.stringify({
            type: 'candleSnapshot',
            req: { coin, interval: '1d', startTime: nowMs - 92 * 86_400_000, endTime: nowMs },
          }),
        });
        return JSON.parse(await res.text()).map((b) => Number(b.c));
      };
      const [btc, eth, tsla] = await Promise.all([loadCloses('BTC'), loadCloses('ETH'), loadCloses('xyz:TSLA')]);
      const returns = (arr) => arr.slice(1).map((c, i) => (c - arr[i]) / arr[i]);
      const corr = (a, b) => {
        const ma = a.reduce((s, x) => s + x, 0) / a.length;
        const mb = b.reduce((s, x) => s + x, 0) / b.length;
        let xy = 0;
        let xx = 0;
        let yy = 0;
        for (let i = 0; i < a.length; i += 1) {
          const dx = a[i] - ma;
          const dy = b[i] - mb;
          xy += dx * dy;
          xx += dx * dx;
          yy += dy * dy;
        }
        return xy / Math.sqrt(xx * yy);
      };
      const btcEth = corr(returns(btc), returns(eth));
      const btcTsla = corr(returns(btc), returns(tsla));
      assert.ok(btcEth > 0.5 && btcEth < 0.99, `BTC/ETH correlation realistic and non-identical (${btcEth})`);
      assert.ok(btcTsla < 0.3, `BTC/TSLA decoupled (${btcTsla})`);
    } finally {
      market.stop();
    }
  });
});
