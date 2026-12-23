import { describe, expect, it } from 'vitest';
import { activityPageCopy } from './activity-page-copy';
import { moneyCopy } from './copy';
import { monthFigures, sourceEntries } from './activity-entries';
import { perpFillOf, venueLines, type VenueFillRead } from './activity-sources';

const close = (realisedPnl: string | null): VenueFillRead => ({
  fillId: 'c1',
  venueClientOrderId: null,
  symbol: 'XJRN-PERP',
  side: 'sell',
  price: '104',
  amount: '1',
  venueFee: '0.05',
  builderFee: '0',
  feeAsset: 'USDC',
  filledAt: '2026-11-14T00:00:00.000Z',
  positionBefore: '1',
  realisedPnl,
});
const activity = (fills: VenueFillRead[]) =>
  sourceEntries(venueLines(fills, [], 'TEST venue', [], [], { includeOrders: true }), {
    owner: null,
    orders: [],
    notes: new Map(),
    t: activityPageCopy.forLocale('en').t,
    bank: moneyCopy.forLocale('en').t,
  });

describe('Money activity', () => {
  // Catches: a missing result counted as a loss and again as a fee in the monthly totals.
  it('keeps a missing result distinct from breakeven and from a loss', () => {
    const missing = activity([close(null)]);
    expect(missing[0]).toMatchObject({ sign: '', said: 'Not reported', money: { amount: null, asset: 'USDC' }, status: 'Filled' });
    expect(monthFigures(missing, 'USDC')).toEqual({ in: null, out: null, fees: '0.05' });
    expect(monthFigures(missing, 'EUR')).toEqual({ in: '0', out: '0', fees: '0' });
    expect(monthFigures(activity([close('0')]), 'USDC')).toEqual({ in: '0', out: '0', fees: '0.05' });
    expect(monthFigures(activity([close('-0.35')]), 'USDC')).toEqual({ in: '0', out: '0.35', fees: '0.05' });
    expect(monthFigures(activity([close('1.2')]), 'USDC')).toEqual({ in: '1.2', out: '0', fees: '0.05' });
  });

  // Catches: counting only the reported part of a split close.
  it('keeps all fees when one fill in the order has no result', () => {
    const entries = activity([
      { ...close('2'), venueClientOrderId: 'split', positionBefore: '2' },
      { ...close(null), venueClientOrderId: 'split', fillId: 'c2' },
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.said).toBe('Not reported');
    expect(monthFigures(entries, 'USDC')).toEqual({ in: null, out: null, fees: '0.1' });
  });
});

describe('perpFillOf', () => {
  // Catches: a share's trade titled by the exchange's code ("xyz:NVDA-PERP long closed"), or missing from Activity filtered to NVDA.
  it('names a share’s market without the exchange’s code and keeps its trade under the share (#16708)', () => {
    const fill = { ...close('12.34'), symbol: 'xyz:NVDA-PERP' };
    const [line] = venueLines([fill], [], 'TEST venue');
    expect(perpFillOf(line!)?.market).toBe('NVDA-PERP');
    expect(activity([fill])[0]).toMatchObject({ coin: 'NVDA', assets: ['NVDA', 'USDC'] });
  });

  // Catches: a closing perp fill whose result the venue left out shown as its fee alone, as if the fee were all it moved; no type or other test reads the unknown-result branch.
  it('a closing perp fill with no reported result shows no amount, never its fee in place of the result', () => {
    const [line] = venueLines([close(null)], [], 'TEST venue');
    expect(perpFillOf(line!)).toEqual({
      market: 'XJRN-PERP',
      move: { side: 'long', turn: 'closed' },
      closing: true,
      result: null,
      shown: null,
    });
  });
  // Catches: two simultaneous fills make a flat position look reversed when an opaque fill ID sorts last for the first execution.
  it('uses the starting position for a split close in either direction and preserves a genuine reversal', () => {
    const move = (side: 'sell' | 'buy', finalSize = '0.0089') => {
      const sign = side === 'sell' ? '' : '-';
      const leg = (fillId: string, amount: string, before: string) => ({
        fillId,
        symbol: 'ETH-PERP',
        venueClientOrderId: 'split',
        side,
        positionBefore: sign + before,
        amount,
        price: '1546.2',
        venueFee: '0.0001',
        builderFee: '0',
        feeAsset: 'USDC',
        filledAt: '2026-12-20T23:30:18.235Z',
      });
      const [line] = venueLines([leg('a', finalSize, '0.0089'), leg('z', '0.0009', '0.0098')], [], 'TEST venue', [], [], {
        includeOrders: true,
      });
      return perpFillOf(line!)?.move;
    };
    expect(move('sell')).toEqual({ side: 'long', turn: 'closed' });
    expect(move('buy')).toEqual({ side: 'short', turn: 'closed' });
    expect(move('sell', '0.0090')).toEqual({ side: 'short', turn: 'turned' });
  });
  // Catches: a position the venue didn't report taken as none, so the first buy it answers with reads "short reduced" or its close loses its result.
  it('names no position change when the venue didn’t say what was held before, and still counts a result it reports', () => {
    const { positionBefore: _, ...unsaid } = close('1.2');
    const later: VenueFillRead = { ...unsaid, fillId: 'c9', side: 'buy', realisedPnl: null, filledAt: '2026-11-15T00:00:00.000Z' };
    const fills = venueLines([later, unsaid], [], 'TEST venue').map(perpFillOf);
    expect(fills.map((fill) => fill?.move)).toEqual([null, null]);
    expect(fills.map((fill) => fill?.result)).toEqual([null, '1.2']);
  });
  // Catches: an order whose fills straddle another order's fill called "closed" while the position is still open.
  it('names no position change when another order moved the position between the fills, and keeps the result and fees', () => {
    const leg = (fillId: string, order: string, side: 'sell' | 'buy', minute: number, positionBefore?: string): VenueFillRead => ({
      ...close(side === 'sell' ? '2' : null),
      fillId,
      venueClientOrderId: order,
      side,
      amount: '0.5',
      filledAt: `2026-11-14T00:0${minute}:00.000Z`,
      positionBefore,
    });
    const long = [leg('f1', 'exit', 'sell', 1, '1'), leg('f2', 'add', 'buy', 2, '0.5'), leg('f3', 'exit', 'sell', 3, '1')];
    const exit = (fills: VenueFillRead[]) =>
      venueLines(fills, [], 'TEST venue', [], [], { includeOrders: true }).find((line) => line.ref === 'exit')!;
    expect(perpFillOf(exit(long))).toEqual({
      market: 'XJRN-PERP',
      move: null,
      closing: true,
      result: '4',
      shown: { amount: '4', asset: 'USDC', up: true },
    });
    const entries = activity(long);
    expect(entries.map((entry) => entry.title).join()).not.toMatch(/closed/i);
    expect(monthFigures(entries, 'USDC')).toEqual({ in: '4', out: '0', fees: '0.15' });
    expect(venueLines(long, [], 'TEST venue').map((line) => perpFillOf(line)?.move?.turn)).toEqual(['reduced', 'added', 'reduced']);

    const flip = (fill: VenueFillRead): VenueFillRead => ({
      ...fill,
      side: fill.side === 'sell' ? 'buy' : 'sell',
      positionBefore: `-${fill.positionBefore}`,
    });
    expect(perpFillOf(exit(long.map(flip)))?.move).toBeNull();
    const unbroken = [leg('f1', 'exit', 'sell', 1, '1'), leg('f3', 'exit', 'sell', 3, '0.5')];
    expect(perpFillOf(exit(unbroken))?.move).toEqual({ side: 'long', turn: 'closed' });
  });
  // Catches: a grouped order judged by its net position change, so a fill's reported loss is dropped or called unknown.
  it('sums the results of the closing fills in a grouped order, and the month matches the executions one by one', () => {
    const leg = (
      fillId: string,
      order: string,
      side: 'sell' | 'buy',
      amount: string,
      positionBefore: string,
      realisedPnl: string | null,
    ) => ({
      ...close(realisedPnl),
      fillId,
      venueClientOrderId: order,
      side,
      amount,
      positionBefore,
      filledAt: `2026-11-14T00:0${fillId}:00.000Z`,
    });
    const both = (fills: VenueFillRead[]) => {
      const grouped = activity(fills);
      const figures = monthFigures(grouped, 'USDC');
      expect(figures).toEqual(monthFigures(activity(fills.map((fill) => ({ ...fill, venueClientOrderId: null }))), 'USDC'));
      return { row: grouped.find((entry) => entry.ref === 'a'), figures };
    };
    const straddled = both([
      leg('1', 'a', 'buy', '0.5', '0', null),
      leg('2', 'b', 'sell', '1', '0.5', '0'),
      leg('3', 'a', 'buy', '0.6', '-0.5', '-3'),
    ]);
    expect(straddled.row).toMatchObject({ sign: '−', money: { amount: '3', asset: 'USDC' }, status: 'Filled' });
    expect(straddled.figures).toEqual({ in: '0', out: '3', fees: '0.15' });

    const closedThenOpened = both([leg('1', 'a', 'buy', '0.5', '-0.5', '-3'), leg('2', 'a', 'buy', '0.5', '0', null)]);
    expect(closedThenOpened.row).toMatchObject({ sign: '−', money: { amount: '3', asset: 'USDC' }, status: 'Filled' });
    expect(closedThenOpened.figures).toEqual({ in: '0', out: '3', fees: '0.1' });

    const winAndLoss = both([leg('1', 'a', 'sell', '0.5', '1', '5'), leg('2', 'a', 'sell', '0.5', '0.5', '-3')]);
    expect(winAndLoss.row).toMatchObject({ sign: '+', money: { amount: '2', asset: 'USDC' } });
    expect(winAndLoss.figures).toEqual({ in: '5', out: '3', fees: '0.1' });

    const across = [leg('1', 'a', 'sell', '0.5', '1', '-3'), leg('2', 'a', 'sell', '0.5', '0.5', '-4')];
    const spot = across.map((fill) => ({ ...fill, symbol: 'ETH-USDC', side: 'buy' as const, realisedPnl: null }));
    const afterFirst = (fills: VenueFillRead[]) => monthFigures(activity(fills), 'USDC', (at) => at > across[0]!.filledAt);
    expect(afterFirst(across)).toEqual({ in: '0', out: '4', fees: '0.05' });
    expect(afterFirst(spot)).toEqual({ in: '0', out: '52', fees: '0.05' });

    const missing = both([leg('1', 'a', 'buy', '0.5', '-0.5', null), leg('2', 'a', 'buy', '0.5', '0', null)]);
    expect(missing.row).toMatchObject({ said: 'Not reported', money: { amount: null } });
    expect(missing.figures).toEqual({ in: null, out: null, fees: '0.1' });
  });
});
