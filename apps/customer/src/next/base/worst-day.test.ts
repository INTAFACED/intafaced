import { describe, expect, it } from 'vitest';
import type { Market, Position } from '../plug.ts';
import type { Facts } from '../plug/lines.ts';
import { answerQuestion } from './command/questions.ts';
import { cmp, div, sub } from './dec.ts';
import {
  dailyBars,
  farthestDays,
  maxRealLossForPosition,
  offeredStop,
  standsAlone,
  unprotectedLine,
  worstDayFromBars,
  worstDayFromPastPrices,
  worstDayFromVenueCandles,
  worstDayStopPrice,
  type DailyPriceBar,
  type FarthestDays,
} from './worst-day.ts';
import { leave } from '../live/lines/leave.ts';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);

const makeBars = (count: number, worstDropIdx: number, worstRiseIdx: number): DailyPriceBar[] =>
  Array.from({ length: count }, (_, i) => {
    const t = NOW - (count - i) * DAY_MS;
    if (i === worstDropIdx) {
      // Exact 14.02% intraday drop from 100000 to 85980, recovering to close at 100000
      return { t, open: '100000', high: '100500', low: '85980', close: '100000' };
    }
    if (i === worstRiseIdx) {
      // Exact 18.5% intraday rise from 100000 to 118500, settling back to close at 100000
      return { t, open: '100000', high: '118500', low: '99500', close: '100000' };
    }
    return { t, open: '100000', high: '102000', low: '98000', close: '100000' };
  });

/** The plain way to find them, which divides every day: what it was before the days were gone through only once. */
function everyDayDivided(bars: readonly DailyPriceBar[]): FarthestDays {
  let [down, up]: [FarthestDays['down'], FarthestDays['up']] = [null, null];
  for (const [i, bar] of bars.entries()) {
    const prev = bars[i - 1];
    const close = prev && bar.t - prev.t <= 2 * DAY_MS ? prev.close : bar.open;
    const top = cmp(close, bar.open) > 0 ? close : bar.open;
    const bottom = cmp(close, bar.open) < 0 ? close : bar.open;
    const [fell, rose] = [div(sub(top, bar.low), top, 'ceil'), div(sub(bar.high, bottom), bottom, 'ceil')];
    if (cmp(fell, down?.move ?? '0') > 0) down = { move: fell, at: bar.t };
    if (cmp(rose, up?.move ?? '0') > 0) up = { move: rose, at: bar.t };
  }
  return { down, up };
}

// Catches: an answer kept after its worst day is over a year old or before a new day counts, and a share off by the last digit.
it('says at every hour of a year what going through all its days again would say', () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
  const start = NOW - 365 * DAY_MS;
  const bars: DailyPriceBar[] = [];
  for (let day = 0; day < 760; day += 1) {
    // some days are missing, and now and then two that stand side by side are equally bad
    if (random(20) === 0) continue;
    const open = 9_000 + random(2_000);
    const [fell, rose] = day % 97 < 2 ? [3_000, 3_000] : [random(1_500), random(1_500)];
    const close = open - fell + random(fell + rose + 1);
    const text = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
    bars.push({ t: start + (day - 380) * DAY_MS, open: text(open), high: text(open + rose), low: text(open - fell), close: text(close) });
  }
  const said = new Map<string, FarthestDays>();
  const plainly = (now: number) => {
    const year = bars.filter((bar) => bar.t >= now - 365 * DAY_MS && bar.t <= now);
    const which = `${year[0]?.t} ${year.at(-1)?.t}`;
    if (!said.has(which)) said.set(which, everyDayDivided(year));
    return said.get(which);
  };
  const wrong: number[] = [];
  const check = (now: number) => {
    if (JSON.stringify(farthestDays(bars, now)) !== JSON.stringify(plainly(now))) wrong.push(now);
  };
  for (let hour = 0; hour <= 365 * 24; hour += 1) check(start + hour * 3_600_000);
  // to the millisecond where a day comes in or leaves, and a clock that was set back
  for (const at of [NOW, start]) for (const by of [-1, 0, 1, -1]) check(at + by);
  expect(wrong).toEqual([]);
  expect(new Set([...said.values()].map((one) => JSON.stringify(one))).size).toBeGreaterThan(5);
});

describe('worst-day unprotected risk math', () => {
  it('computes the exact worst 24-hour drop and rise over the past year from daily bars, PastPrices, and VenueCandles', () => {
    const bars = makeBars(30, 10, 20);
    const fromBars = worstDayFromBars(bars, NOW);
    expect(fromBars.down).toBe('0.1402');
    expect(fromBars.up).toBe('0.185');

    // Compact PastPrices produces the exact same answer.
    const from = new Date(bars[0]!.t).toISOString();
    const fromPast = worstDayFromPastPrices(
      {
        from,
        at: bars.map((_, i) => String(i)).join(' '),
        open: bars.map((b) => b.open).join(' '),
        high: bars.map((b) => b.high).join(' '),
        low: bars.map((b) => b.low).join(' '),
        close: bars.map((b) => b.close).join(' '),
      },
      NOW,
    );
    expect(fromPast).toEqual(fromBars);

    // Raw VenueCandle[] produces the exact same answer.
    const fromCandles = worstDayFromVenueCandles(
      bars.map((b) => ({
        openAt: new Date(b.t).toISOString(),
        openPrice: b.open,
        highPrice: b.high,
        lowPrice: b.low,
        closePrice: b.close,
      })),
      NOW,
    );
    expect(fromCandles).toEqual(fromBars);
  });

  // Catches: the same answer read anew for each who asks, so that its year is gone through again each time.
  it('gives the same days for the same answer', () => {
    const raw = { from: new Date(NOW - DAY_MS).toISOString(), at: '0', open: '10', high: '11', low: '9', close: '10' };
    expect(dailyBars(raw)).toBe(dailyBars(raw));
    expect(dailyBars({ ...raw, low: '8' })[0]?.low).toBe('8');
  });

  it('ignores bars older than 365 days and refuses to guess with fewer than 7 days of history', () => {
    const oldCrash: DailyPriceBar = { t: NOW - 400 * DAY_MS, open: '100000', high: '100000', low: '40000', close: '50000' };
    const recent = makeBars(10, 3, 6);
    const res = worstDayFromBars([oldCrash, ...recent], NOW);
    expect(res.down).toBe('0.1402');

    // Too few days -> unknown -> explicit 10% fallback instead of understating risk.
    const shortHistory = worstDayFromBars(recent.slice(0, 6), NOW);
    expect(shortHistory).toEqual({ down: null, up: null });
  });

  it('produces the exact verifiable worst-day sentence for a 10x BTC trade and falls back explicitly to 10% when history is unread', () => {
    // 10x BTC long worth $14,619, $4,190 cross equity, liquidation cap $4,189.41.
    const pos: Pick<Position, 'market' | 'side' | 'mark' | 'marginMode' | 'margin' | 'profit'> = {
      market: 'BTC-PERP',
      side: 'long',
      mark: '90000',
      marginMode: 'cross',
      margin: '1461.90',
      profit: '0',
    };
    const bareSize = '0.162433333333333333'; // ~ $14,619
    const maxLoss = maxRealLossForPosition(pos, bareSize, '4190', '4189.41');
    expect(maxLoss).toBe('4189.41');

    const withHistory = unprotectedLine({
      coin: 'BTC',
      side: 'long',
      bareSize,
      mark: '90000',
      kind: 'no-stop',
      maxLoss,
      worstDay: { down: '0.1402', up: '0.185' },
    });
    expect(withHistory.source).toBe('worst-day');
    expect(withHistory.words).toBe('Your BTC trade has no auto-sell; this year’s worst drop would cost $2,050. Want one?');
    expect(withHistory.words).not.toContain('bad night');

    const withoutHistory = unprotectedLine({
      coin: 'BTC',
      side: 'long',
      bareSize,
      mark: '90000',
      kind: 'no-stop',
      maxLoss,
      worstDay: null,
    });
    expect(withoutHistory.source).toBe('fallback-10pct');
    expect(withoutHistory.words).toBe('Your BTC trade has no auto-sell; a 10% drop would cost $1,462. Want one?');
    expect(withoutHistory.words).not.toContain('bad night');
  });

  it('never reports a dollar figure above what the person can really lose (isolated, cross, and non-whole caps)', () => {
    // 25x isolated long ($14,619 notional, $600 isolated margin) with 14% worst day -> capped strictly at $600.
    const isoPos: Pick<Position, 'market' | 'side' | 'mark' | 'marginMode' | 'margin' | 'profit'> = {
      market: 'BTC-PERP',
      side: 'long',
      mark: '90000',
      marginMode: 'isolated',
      margin: '1000',
      profit: '-400',
    };
    const isoCap = maxRealLossForPosition(isoPos, '0.162433', '50000');
    expect(isoCap).toBe('600');
    const isoRes = unprotectedLine({
      coin: 'BTC',
      side: 'long',
      bareSize: '0.162433',
      mark: '90000',
      kind: 'no-stop',
      maxLoss: isoCap,
      worstDay: { down: '0.1402', up: '0.185' },
    });
    expect(isoRes.words).toBe('Your BTC trade has no auto-sell; this year’s worst drop would cost up to $600. Want one?');
    expect(cmp(isoRes.cost!, isoCap!)).toBeLessThanOrEqual(0);

    // Cross short with non-whole equity $1,200.50 and huge 45% worst up-day -> NEVER rounds up to $1,201 and NEVER says "auto-sell"!
    const shortRes = unprotectedLine({
      coin: 'SOL',
      side: 'short',
      bareSize: '50',
      mark: '200',
      kind: 'no-stop',
      maxLoss: '1200.50',
      worstDay: { down: '0.20', up: '0.45' },
    });
    expect(shortRes.words).toBe('Your SOL trade has no auto-close; this year’s worst rise would cost up to $1,200.50. Want one?');
    expect(shortRes.words).not.toContain('auto-sell');
    expect(cmp(shortRes.cost!, '1200.50')).toBeLessThanOrEqual(0);

    // Short without history explicitly says "auto-close" and "a 10% rise".
    const shortFallback = unprotectedLine({
      coin: 'SOL',
      side: 'short',
      bareSize: '50',
      mark: '200',
      kind: 'no-stop',
      maxLoss: '5000',
      worstDay: null,
    });
    expect(shortFallback.words).toBe('Your SOL trade has no auto-close; a 10% rise would cost $1,000. Want one?');
    expect(shortFallback.words).not.toContain('auto-sell');
  });

  // Catches: $1,800 for a trade that may have only $100 behind it, because nobody had said what lies behind it.
  it('names no loss while nobody knows what stands behind a trade, and the size of the trade never stands in for it', () => {
    const pos = { side: 'long', mark: '180', marginMode: 'cross', margin: '1800', profit: '0' } as const;
    const said = (maxLoss: string | null) =>
      unprotectedLine({ coin: 'NVDA', side: 'long', bareSize: '100', mark: '180', kind: 'no-stop', maxLoss, worstDay: null });
    expect(maxRealLossForPosition(pos, '100', null)).toBeNull();
    expect(maxRealLossForPosition({ ...pos, side: 'short' }, '100', null)).toBeNull();
    expect(maxRealLossForPosition({ ...pos, marginMode: 'isolated', margin: '' }, '100', '5000')).toBeNull();
    expect(said(null)).toMatchObject({ cost: null, words: expect.stringContaining('can’t be read right now') });

    expect(maxRealLossForPosition(pos, '100', '5000')).toBe('5000');
    expect(said('5000').words).toBe('Your NVDA trade has no auto-sell; a 10% drop would cost $1,800. Want one?');
    expect(maxRealLossForPosition(pos, '100', '1200')).toBe('1200');
    expect(said('1200').words).toBe('Your NVDA trade has no auto-sell; a 10% drop would cost up to $1,200. Want one?');
    // The exchange's own liquidation price counts what is behind the trade, so what can go there is an answer without it.
    expect(maxRealLossForPosition(pos, '100', null, '950')).toBe('950');
    // No price falls below 0.
    expect(maxRealLossForPosition(pos, '100', '50000')).toBe('18000');
    expect(maxRealLossForPosition({ ...pos, side: 'short' }, '100', '50000')).toBe('50000');
  });

  it('produces the exact same sentence across Home/Desk (leave) and Search line (answerQuestion)', () => {
    const market: Market = {
      id: 'BTC-PERP',
      base: 'BTC',
      quote: 'USDC',
      name: 'Bitcoin',
      kind: 'perp',
      group: 'crypto',
      open: true,
      closed: null,
      maxLeverage: 40,
      sizeStep: '0.001',
      priceStep: () => '1',
      minValue: '10',
    };
    const pos: Position = {
      market: 'BTC-PERP',
      side: 'long',
      size: '0.2',
      entry: '90000',
      mark: '90000',
      value: '18000',
      profit: '0',
      share: '0',
      margin: '1800',
      leverage: '10',
      marginMode: 'cross',
      liquidation: '84300',
      room: '0.0633',
      stop: null,
      target: null,
      guardsRead: 'known',
      paid: null,
      openedAt: NOW - 3_600_000,
    };
    const worstDay = { 'BTC-PERP': { down: '0.14', up: '0.12' } };
    const facts: Facts = {
      now: NOW,
      mode: 'test',
      account: {
        is: 'known',
        at: NOW,
        value: { equity: '10000', free: '8200', withdrawable: '8200', marginUsed: '1800', openProfit: '0' },
      },
      positions: { is: 'known', at: NOW, value: [pos] },
      orders: { is: 'known', at: NOW, value: [] },
      markets: { is: 'known', at: NOW, value: [market] },
      quotes: { is: 'known', at: NOW, value: {} },
      dangers: { is: 'known', at: NOW, value: [] },
      worstDay,
    };

    const homeDesk = leave(facts);
    expect(homeDesk?.words).toBe('BTC’s worst day this year would close your trade, costing $2,520.');

    // Search line with shared `line` keeps the full sentence verbatim (and German still recognizes no-stop).
    const askWithLine = answerQuestion({ intent: 'safety', de: false, when: 'week', direct: true }, { now: NOW, line: homeDesk });
    expect(`${askWithLine.why}.`).toBe(homeDesk!.words);
    const askWithLineDe = answerQuestion({ intent: 'safety', de: true, when: 'week', direct: true }, { now: NOW, line: homeDesk });
    expect(askWithLineDe.why).toBe('Dein BTC-Kauf hat keinen Auto-Verkauf bei Kursfall. Möchtest du einen?');

    // When a bare trade's worst day would NOT liquidate it (26% room vs 14% worst day), Home/Desk stay quiet
    // (`no_stop_prod_wd_liq`), while "Am I safe?" STILL says it has no auto-sell and what its worst day would cost!
    const quietPos: Position = { ...pos, liquidation: '66600', room: '0.26' };
    const quietFacts: Facts = { ...facts, positions: { is: 'known', at: NOW, value: [quietPos] } };
    const quietLine = leave(quietFacts);
    expect(quietLine).toBeNull();

    const askQuietBare = answerQuestion(
      { intent: 'safety', de: false, when: 'week', direct: true },
      {
        now: NOW,
        line: quietLine,
        positions: [quietPos],
        equity: '10000',
        dangers: [
          { kind: 'no stop', market: 'BTC-PERP', words: 'old danger words', cost: '4189.41', when: 'at worst, if it falls 26%', fix: null },
        ],
        worstDay,
      },
    );
    expect(askQuietBare.is).toBe('no');
    expect(askQuietBare.why).toBe('Your BTC trade has no auto-sell; this year’s worst drop would cost $2,520. Want one?');
  });

  it('proposes min(0.5 × worst day, 0.85 × room) for long and short, and returns null when worst day cannot be read', () => {
    // Long where 0.5 × worstDay (10.535%) < 0.85 × room (15.61%): 49000 - floor(49000 * 0.10535) = 43837.85 -> ceil step 43838.
    expect(
      worstDayStopPrice({
        side: 'long',
        mark: '49000',
        liquidation: '40000',
        worstDay: { down: '0.2107', up: '0.18' },
        tick: '1',
      }),
    ).toBe('43838');

    // Long capped at 0.85 × room: 90000 - 0.85 * (90000 - 84300) = 90000 - 4845 = 85155.
    expect(
      worstDayStopPrice({
        side: 'long',
        mark: '90000',
        liquidation: '84300',
        worstDay: { down: '0.14', up: '0.12' },
        tick: '1',
      }),
    ).toBe('85155');

    // Short where 0.5 × worstDay (20%) < 0.85 × room (25.5%): 800 + 160 = 960.
    expect(
      worstDayStopPrice({
        side: 'short',
        mark: '800',
        liquidation: '1040',
        worstDay: { down: '0.25', up: '0.40' },
        tick: '0.1',
      }),
    ).toBe('960');

    // Short capped at 0.85 × room: 50000 + 0.85 * (54000 - 50000) = 53400.
    expect(
      worstDayStopPrice({
        side: 'short',
        mark: '50000',
        liquidation: '54000',
        worstDay: { down: '0.21', up: '0.18' },
        tick: '1',
      }),
    ).toBe('53400');

    // Unreadable worst day -> null (callers keep existing proposal rather than inventing one).
    expect(
      worstDayStopPrice({
        side: 'long',
        mark: '90000',
        liquidation: '84300',
        worstDay: null,
        tick: '1',
      }),
    ).toBeNull();
    expect(
      worstDayStopPrice({
        side: 'short',
        mark: '50000',
        liquidation: '54000',
        worstDay: { down: '0.21', up: null },
        tick: '1',
      }),
    ).toBeNull();

    // Already at or past liquidation -> null.
    expect(
      worstDayStopPrice({
        side: 'long',
        mark: '84000',
        liquidation: '84300',
        worstDay: { down: '0.14', up: '0.12' },
        tick: '1',
      }),
    ).toBeNull();
  });

  it('offers the wide stop only alone on its money, and only where its worst fill still comes before the forced close', () => {
    const one = { side: 'long', mark: '100', liquidation: '81', worstDay: { down: '0.14', up: '0.12' }, tick: '0.01' } as const;
    expect(offeredStop({ ...one, alone: true, tested: '95' })).toBe('93');
    expect(offeredStop({ ...one, alone: false, tested: '95' })).toBeNull();
    // 89.5 could fill at 79.66, behind the forced close at 81: the tested price, and the wide one only where there is none.
    const wild = { ...one, worstDay: { down: '0.21', up: '0.2' } };
    expect(offeredStop({ ...wild, alone: true, tested: '95' })).toBe('95');
    expect(offeredStop({ ...wild, alone: true, tested: null })).toBe('89.5');
    const short = { ...one, side: 'short', liquidation: '119', worstDay: { down: '0.1', up: '0.2' } } as const;
    expect(offeredStop({ ...short, alone: true, tested: '105' })).toBe('105');
    expect(offeredStop({ ...short, liquidation: '123', alone: true, tested: '105' })).toBe('110');
  });

  it('counts a trade as alone with money of its own, or as the only one on the shared money', () => {
    const btc = { market: 'BTC-PERP', marginMode: 'cross' } as const;
    const eth = { market: 'ETH-PERP', marginMode: 'cross' } as const;
    expect(standsAlone(btc, [btc])).toBe(true);
    expect(standsAlone(btc, [btc, { ...eth, marginMode: 'isolated' }])).toBe(true);
    expect(standsAlone({ ...btc, marginMode: 'isolated' }, [btc, eth])).toBe(true);
    expect(standsAlone(btc, [btc, eth])).toBe(false);
    expect(standsAlone(btc, null)).toBe(false);
  });
});
