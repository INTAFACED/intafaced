import { describe, expect, it } from 'vitest';
import { perpBook, plusPerps, type PerpFill, type PerpPosition } from './pnl-perps';

const long: PerpPosition = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.15',
  entryPrice: '45210',
  markPrice: '46923',
  unrealisedPnl: '256.95',
  leverageBps: 50_000,
};
const fill = (over: Partial<PerpFill>): PerpFill => ({
  fillId: 'f1',
  symbol: 'BTC-PERP',
  side: 'sell',
  price: '48000',
  amount: '0.15',
  venueFee: '0.5',
  builderFee: '0.1',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2026-12-05T10:00:00.000Z',
  ...over,
});
const PERPS = new Set(['BTC-PERP', 'ETH-PERP']);

describe('Profit and loss reads the venue’s perpetual positions', () => {
  // Catches: a perpetual's realised, unrealised or fees summed wrong, an opening fill counted as closed, or a cost the venue never gave counted as zero; these are decimal sums over the venue's fills that no type checks.
  it('counts open and closed perpetuals from the venue, leaves spot fills to the tax book, and never turns an unknown into zero', () => {
    {
      const book = perpBook([long], [], PERPS);
      expect(book.open).toHaveLength(1);
      expect(book.open[0]).toMatchObject({ symbol: 'BTC-PERP', side: 'long', unrealisedUsd: '256.95', times: '5' });
      expect(book.open[0]!.costUsd).toBe('6781.5');
      expect(book.open[0]!.worthUsd).toBe('7038.45');
      expect(Number(book.open[0]!.ratio)).toBeCloseTo(0.0379, 4);
      expect(book.unrealisedUsd).toBe('256.95');
      expect(book.realisedUsd).toBeNull();
    }
    {
      const book = perpBook(
        [],
        [
          fill({ fillId: 'open', side: 'buy', realisedPnl: null, filledAt: '2026-12-01T00:00:00.000Z' }),
          fill({ fillId: 'zero', side: 'buy', realisedPnl: '0', filledAt: '2026-12-02T00:00:00.000Z' }),
          fill({ fillId: 'close-long', side: 'sell', realisedPnl: '412.3', filledAt: '2026-12-05T00:00:00.000Z' }),
          fill({ fillId: 'close-short', symbol: 'ETH-PERP', side: 'buy', realisedPnl: '-146.9', filledAt: '2026-12-06T00:00:00.000Z' }),
        ],
        PERPS,
      );
      expect(book.closed.map((c) => [c.id, c.side, c.realisedUsd])).toEqual([
        ['close-short', 'short', '-146.9'],
        ['close-long', 'long', '412.3'],
      ]);
      expect(book.closed.map((c) => [c.proceedsUsd, c.costUsd])).toEqual([
        ['7053.1', '7200'],
        ['7200', '6787.7'],
      ]);
      expect(book.realisedUsd).toBe('265.4');
      expect(book.feesUsd).toBe('2.4');
    }
    {
      const book = perpBook([], [fill({ symbol: 'BTC/USDC', realisedPnl: '5' }), fill({ fillId: 'f2', feeAsset: 'HYPE' })], PERPS);
      expect(book.closed).toHaveLength(0);
      expect(book.feesUsd).toBeNull();
    }
    {
      expect(plusPerps({ kind: 'none', reason: 'no_trades' }, '256.95')).toEqual({ kind: 'value', usd: '256.95' });
      expect(plusPerps({ kind: 'value', usd: '10' }, '-2.5')).toEqual({ kind: 'value', usd: '7.5' });
      expect(plusPerps({ kind: 'unknown', reason: 'cost_unknown' }, '5')).toEqual({ kind: 'unknown', reason: 'cost_unknown' });
      expect(plusPerps({ kind: 'none', reason: 'no_trades' }, null)).toEqual({ kind: 'none', reason: 'no_trades' });
    }
  });
});
