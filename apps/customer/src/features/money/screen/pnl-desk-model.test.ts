import { describe, expect, it } from 'vitest';
import { coinResults, fundingTotal, plus } from './pnl-desk-model';

describe('coinResults', () => {
  it('adds spot and perpetuals per coin, ranks the best and worst, and sorts by total', () => {
    const rows = coinResults({
      assets: [
        { asset: 'BTC', unrealisedUsd: '120.5', reason: null },
        { asset: 'ETH', unrealisedUsd: '-40', reason: null },
      ],
      sales: [{ assetId: 'BTC', realizedUsd: '10', counted: 'all' }],
      perpsOpen: [{ coin: 'ETH', unrealisedUsd: '-60' }],
      perpsClosed: [{ coin: 'SOL', realisedUsd: '5.25' }],
    });
    expect(rows.map((row) => [row.coin, row.total, row.rank])).toEqual([
      ['BTC', { kind: 'value', usd: '130.5' }, 'best'],
      ['SOL', { kind: 'value', usd: '5.25' }, null],
      ['ETH', { kind: 'value', usd: '-100' }, 'worst'],
    ]);
    expect(rows[0]!.share).toBe(100);
  });

  it('gives a coin with an unknown part no total and no rank, and never shows it as zero', () => {
    const rows = coinResults({
      assets: [
        { asset: 'AVAX', unrealisedUsd: null, reason: 'cost_unknown' },
        { asset: 'BTC', unrealisedUsd: '3', reason: null },
      ],
      sales: [],
      perpsOpen: [],
      perpsClosed: [],
    });
    const avax = rows.find((row) => row.coin === 'AVAX')!;
    expect(avax.total).toEqual({ kind: 'unknown' });
    expect(avax.rank).toBeNull();
    expect(avax.share).toBeNull();
    expect(rows.at(-1)!.coin).toBe('AVAX');
  });

  it('leaves out what the person chose not to count', () => {
    const rows = coinResults({
      assets: [{ asset: 'DOGE', unrealisedUsd: null, reason: 'not_counted' }],
      sales: [{ assetId: 'DOGE', realizedUsd: null, counted: 'none' }],
      perpsOpen: [],
      perpsClosed: [],
    });
    expect(rows).toEqual([]);
  });
});

describe('fundingTotal', () => {
  it('nets dollar payments, received positive', () => {
    expect(
      fundingTotal([
        { amount: '0.603', asset: 'USDC' },
        { amount: '-1.4712', asset: 'USDC' },
      ]),
    ).toEqual({ kind: 'value', usd: '-0.8682' });
  });
  it('is unknown when a payment is in another asset, and none when there are no payments', () => {
    expect(fundingTotal([{ amount: '1', asset: 'HYPE' }])).toEqual({ kind: 'unknown' });
    expect(fundingTotal([])).toEqual({ kind: 'none' });
  });
});

describe('plus', () => {
  it('keeps unknown unknown and treats none as nothing to add', () => {
    expect(plus({ kind: 'none' }, { kind: 'value', usd: '2' })).toEqual({ kind: 'value', usd: '2' });
    expect(plus({ kind: 'unknown' }, { kind: 'value', usd: '2' })).toEqual({ kind: 'unknown' });
  });
});
