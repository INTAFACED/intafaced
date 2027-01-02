import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueOrder, UserVenuePosition, VenueCandle } from '@intafaced/venue-contracts';
import { describe, expect, it } from 'vitest';
import {
  coinOfSymbol,
  evaluateForcedClose,
  evaluateStopCover,
  evaluateUnprotected,
  formatCappedUsd,
  positionsFingerprint,
  worstDayFromCandles,
} from './urgent-notice-math.js';

const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);
const DAY_MS = 86_400_000;

function makePosition(over: Partial<UserVenuePosition> = {}): UserVenuePosition {
  return {
    symbol: 'BTC-PERP',
    side: 'long',
    size: parseAmount('0.0652'),
    entryPrice: parseAmount('50000'),
    markPrice: parseAmount('50000'),
    unrealisedPnl: parseAmount('0'),
    marginMode: 'cross',
    margin: parseAmount('326'),
    leverageBps: 100_000,
    // 16% away from $50,000 mark: BTC's 21.07% worst day reaches and closes it (`no_stop_prod_wd_liq`).
    liquidationPrice: { known: true, value: parseAmount('42000') },
    ...over,
  };
}

function makeStopOrder(over: Partial<UserVenueOrder> = {}): UserVenueOrder {
  return {
    venueOrderId: 'ord-1',
    venueClientOrderId: 'cloid-1',
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'market',
    timeInForce: 'GTC',
    price: parseAmount('48000'),
    amount: parseAmount('0.0652'),
    filled: parseAmount('0'),
    remaining: parseAmount('0.0652'),
    averagePrice: null,
    status: 'open',
    locked: parseAmount('0'),
    lockedAsset: 'USDC',
    reduceOnly: true,
    trigger: { role: 'stop_loss', source: 'mark', price: parseAmount('48000'), state: 'waiting', triggeredAt: null, failure: null },
    ...over,
  };
}

function makeDailyCandles(days: number, dropDayIndex: number, dropFrom: string, dropLow: string): VenueCandle[] {
  const out: VenueCandle[] = [];
  for (let i = 0; i < days; i++) {
    const openAt = new Date(NOW - (days - i) * DAY_MS);
    const isDrop = i === dropDayIndex;
    out.push({
      openAt,
      openPrice: parseAmount(isDrop ? dropFrom : '50000'),
      highPrice: parseAmount(isDrop ? dropFrom : '50500'),
      lowPrice: parseAmount(isDrop ? dropLow : '49500'),
      closePrice: parseAmount('50000'),
      baseVolume: parseAmount('1000'),
    });
  }
  return out;
}

describe('urgent-notice-math (exact screen parity)', () => {
  it('computes the exact same past-year worst-day dollar cost as the screen (BTC 21.07% drop -> $687)', () => {
    // 0.0652 BTC at $50,000 = $3,260 notional; 21.07% drop = $686.882 -> $687 whole dollars.
    const candles = makeDailyCandles(30, 10, '100000', '78930');
    const wd = worstDayFromCandles(candles, NOW);
    expect(wd.down).toBe(parseAmount('0.2107'));

    const pos = makePosition();
    const cover = evaluateStopCover(pos, []);
    expect(cover).toEqual({ kind: 'none' });

    const finding = evaluateUnprotected({ position: pos, cover, shared: parseAmount('10000'), worstDay: wd });
    expect(finding).toEqual({
      bucket: 'unprotected',
      danger: 'no_stop',
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      cost: '687',
      costIsMost: false,
      basis: 'worst_day',
      distancePct: null,
      coveredShare: null,
    });
  });

  it('caps unprotected cost at what the person can really lose, and says no sum where nobody knows what that is', () => {
    const wd = { down: parseAmount('0.35'), up: parseAmount('0.35') };

    // Cross BTC long ($10,000 notional * 35% = $3,500) capped at the $1,234.56 behind it.
    const mainPos = makePosition({ size: parseAmount('0.2'), markPrice: parseAmount('50000'), marginMode: 'cross' });
    const mainFinding = evaluateUnprotected({
      position: mainPos,
      cover: { kind: 'none' },
      shared: parseAmount('1234.569'),
      worstDay: wd,
    });
    expect(mainFinding?.cost).toBe('1,234.56'); // strictly floored, never rounded up past cap
    expect(mainFinding?.costIsMost).toBe(true); // the push says "up to", like the app

    // The same without an answer about what is behind it, in every list of markets and on both sides.
    for (const symbol of ['BTC-PERP', 'xyz:NVDA-PERP'])
      for (const side of ['long', 'short'] as const) {
        const liquidationPrice = { known: true, value: parseAmount(side === 'long' ? '42000' : '58000') } as const;
        const unread = {
          position: makePosition({ symbol, side, liquidationPrice }),
          cover: { kind: 'none' },
          shared: null,
          worstDay: wd,
        } as const;
        expect(evaluateUnprotected(unread)).toMatchObject({ cost: null, costIsMost: false, basis: 'unread' });
      }

    // Isolated position capped at isolated backing (margin + unrealisedPnl).
    const isoPos = makePosition({
      size: parseAmount('0.2'),
      markPrice: parseAmount('50000'),
      marginMode: 'isolated',
      margin: parseAmount('600'),
      unrealisedPnl: parseAmount('-50'),
    });
    const isoFinding = evaluateUnprotected({ position: isoPos, cover: { kind: 'none' }, shared: parseAmount('50000'), worstDay: wd });
    expect(isoFinding?.cost).toBe('550');
    expect(isoFinding?.costIsMost).toBe(true);
  });

  it('stays quiet for a bare trade whose worst day this year would not force-close it, while keeping partial/late stops active', () => {
    const wd = { down: parseAmount('0.2107'), up: parseAmount('0.18') };
    // 24% away from $50,000 mark -> survives a 21.07% worst day -> no_stop returns null (matches Home/Desk).
    const safeBare = makePosition({ liquidationPrice: { known: true, value: parseAmount('38000') } });
    expect(evaluateUnprotected({ position: safeBare, cover: { kind: 'none' }, shared: parseAmount('10000'), worstDay: wd })).toBeNull();

    // No liquidation price -> returns null.
    const noLiq = makePosition({ liquidationPrice: { known: false, none: true } });
    expect(evaluateUnprotected({ position: noLiq, cover: { kind: 'none' }, shared: parseAmount('10000'), worstDay: wd })).toBeNull();

    // Catches: no warning at all for a trade without a stop where the exchange doesn't say at which price it would close it. Nobody claims a price then.
    const unknown = makePosition({ liquidationPrice: { known: false } });
    const evaluate = (orders: readonly UserVenueOrder[]) =>
      evaluateUnprotected({ position: unknown, cover: evaluateStopCover(unknown, orders), shared: parseAmount('10000'), worstDay: wd });
    expect(evaluate([])).toMatchObject({ danger: 'no_stop', basis: 'unread', cost: null });
    // It has a stop, and nobody can tell which comes first: that is no "no stop".
    expect(evaluate([makeStopOrder()])).toBeNull();

    // Partial stop and late stop STILL emit even when liquidation is 24% away.
    const partFinding = evaluateUnprotected({
      position: safeBare,
      cover: { kind: 'part', covered: parseAmount('0.0252'), bare: parseAmount('0.04'), coveredShare: '38%' },
      shared: parseAmount('10000'),
      worstDay: wd,
    });
    expect(partFinding?.danger).toBe('part_stop');

    const lateFinding = evaluateUnprotected({
      position: safeBare,
      cover: { kind: 'late' },
      shared: parseAmount('10000'),
      worstDay: wd,
    });
    expect(lateFinding?.danger).toBe('late_stop');
  });

  it('falls back cleanly to an explicit 10% move when daily history has fewer than 7 days', () => {
    const shortHistory = makeDailyCandles(4, 2, '100000', '70000');
    const wd = worstDayFromCandles(shortHistory, NOW);
    expect(wd).toEqual({ down: null, up: null });

    // Liquidation 8% away ($46,000) -> 10% fallback closes it; 15% away ($42,500) -> stays quiet.
    const pos = makePosition({
      size: parseAmount('0.1'),
      markPrice: parseAmount('50000'),
      liquidationPrice: { known: true, value: parseAmount('46000') },
    }); // $5,000
    const finding = evaluateUnprotected({ position: pos, cover: { kind: 'none' }, shared: parseAmount('10000'), worstDay: wd });
    expect(finding?.basis).toBe('ten_pct');
    expect(finding?.cost).toBe('500');

    const safePos = makePosition({
      size: parseAmount('0.1'),
      markPrice: parseAmount('50000'),
      liquidationPrice: { known: true, value: parseAmount('42500') },
    });
    expect(evaluateUnprotected({ position: safePos, cover: { kind: 'none' }, shared: parseAmount('10000'), worstDay: wd })).toBeNull();
  });

  it('recognizes whole stops (including remaining === 0 position-wide stops), partial stops, late stops, and rejects limit/waiting stops', () => {
    const pos = makePosition({
      size: parseAmount('1'),
      markPrice: parseAmount('50000'),
      liquidationPrice: { known: true, value: parseAmount('45000') },
    });

    // Whole stop with matching size
    expect(evaluateStopCover(pos, [makeStopOrder({ remaining: parseAmount('1') })])).toEqual({ kind: 'whole' });
    // Hyperliquid position-wide stop with remaining === 0
    expect(evaluateStopCover(pos, [makeStopOrder({ remaining: parseAmount('0') })])).toEqual({ kind: 'whole' });
    // Limit stop does NOT protect
    expect(evaluateStopCover(pos, [makeStopOrder({ type: 'limit', remaining: parseAmount('1') })])).toEqual({ kind: 'none' });
    // Waiting-for-entry stop does NOT protect
    expect(evaluateStopCover(pos, [makeStopOrder({ waitsForEntry: true, remaining: parseAmount('1') })])).toEqual({ kind: 'none' });
    // Stop at or past liquidation -> late
    expect(
      evaluateStopCover(pos, [
        makeStopOrder({
          remaining: parseAmount('1'),
          trigger: { role: 'stop_loss', source: 'mark', price: parseAmount('44000'), state: 'waiting', triggeredAt: null, failure: null },
        }),
      ]),
    ).toEqual({ kind: 'late' });
    // Partial stop (40% covered -> 60% bare)
    const part = evaluateStopCover(pos, [makeStopOrder({ remaining: parseAmount('0.4') })]);
    expect(part).toEqual({
      kind: 'part',
      covered: parseAmount('0.4'),
      bare: parseAmount('0.6'),
      coveredShare: '40%',
    });
  });

  it('flags forced close only strictly below 10% from liquidation with capped dollar cost', () => {
    // 10% away -> NOT near liquidation
    const safePos = makePosition({
      size: parseAmount('0.2'),
      markPrice: parseAmount('50000'),
      liquidationPrice: { known: true, value: parseAmount('45000') },
    });
    expect(evaluateForcedClose(safePos, parseAmount('10000'))).toBeNull();

    // 4.2% away -> near liquidation ($50,000 -> $47,900 = $2,100 * 0.2 = $420)
    const nearPos = makePosition({
      size: parseAmount('0.2'),
      markPrice: parseAmount('50000'),
      liquidationPrice: { known: true, value: parseAmount('47900') },
    });
    expect(evaluateForcedClose(nearPos, parseAmount('10000'))).toEqual({
      bucket: 'forced_close',
      danger: 'forced_close',
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      cost: '420',
      costIsMost: false,
      basis: 'liquidation',
      distancePct: '4.2',
      coveredShare: null,
    });

    // The same trade with less money behind it than the move costs: the figure is the most it can take.
    expect(evaluateForcedClose(nearPos, parseAmount('300'))).toMatchObject({ cost: '300', costIsMost: true });
    // Exactly at liquidation: no move is left to count, so the figure is the cap itself.
    const atPos = makePosition({ liquidationPrice: { known: true, value: parseAmount('50000') } });
    // Catches: "0.1% from liquidation" for a trade that is there, or past it.
    const pastPos = makePosition({ liquidationPrice: { known: true, value: parseAmount('50500') } });
    for (const one of [atPos, pastPos])
      expect(evaluateForcedClose(one, parseAmount('300'))).toMatchObject({ cost: '300', costIsMost: true, distancePct: '0' });
  });

  it('produces stable symbol names, dollar formats, and position fingerprints', () => {
    expect(coinOfSymbol('BTC-PERP')).toBe('BTC');
    expect(coinOfSymbol('xyz:NVDA-PERP')).toBe('NVDA');
    expect(formatCappedUsd(parseAmount('99.551'), null)).toBe('99.56');
    expect(formatCappedUsd(parseAmount('100.01'), null)).toBe('101');
    expect(positionsFingerprint([makePosition({ symbol: 'SOL-PERP' }), makePosition({ symbol: 'BTC-PERP' })])).toBe(
      'BTC-PERP:long:0.0652:cross|SOL-PERP:long:0.0652:cross',
    );
  });
});
