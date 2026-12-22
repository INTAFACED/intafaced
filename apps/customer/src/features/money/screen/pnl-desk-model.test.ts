import { describe, expect, it } from 'vitest';
import { coinResults, fundingTotal, knownPart, knownSoFar, plus } from './pnl-desk-model';

describe('coinResults', () => {
  // Catches: a coin's result that leaves out its perpetuals, or a rank given to the wrong coin.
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

  // Catches: an unknown cost shown as a zero result, or ranked as if it were known.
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

  // Catches: a coin the person excluded coming back into their results.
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
  // Catches: funding paid counted as funding received.
  it('nets dollar payments, received positive', () => {
    expect(
      fundingTotal([
        { amount: '0.603', asset: 'USDC' },
        { amount: '-1.4712', asset: 'USDC' },
      ]),
    ).toEqual({ kind: 'value', usd: '-0.8682' });
  });
  // Catches: another asset's amount added up as if it were dollars, or no payments shown as an unknown.
  it('is unknown when a payment is in another asset, and none when there are no payments', () => {
    expect(fundingTotal([{ amount: '1', asset: 'HYPE' }])).toEqual({ kind: 'unknown' });
    expect(fundingTotal([])).toEqual({ kind: 'none' });
  });
});

describe('plus', () => {
  // Catches: a total that hides an unknown part, or an absent part that makes a known total unknown.
  it('keeps unknown unknown and treats none as nothing to add', () => {
    expect(plus({ kind: 'none' }, { kind: 'value', usd: '2' })).toEqual({ kind: 'value', usd: '2' });
    expect(plus({ kind: 'unknown' }, { kind: 'value', usd: '2' })).toEqual({ kind: 'unknown' });
  });
});

describe('knownSoFar', () => {
  // Catches: a partial sum shown without its count, or shown as the whole result.
  it('adds only the coins it knows, says how many, and steps aside when the whole is known or nothing is', () => {
    const some = [{ kind: 'value', usd: '-40.5' }, { kind: 'unknown' }, { kind: 'none' }, { kind: 'value', usd: '10' }] as const;
    expect(knownSoFar(some)).toEqual({ usd: '-30.5', known: 2, of: 3 });
    expect(knownSoFar([{ kind: 'value', usd: '10' }, { kind: 'none' }])).toBeNull();
    expect(knownSoFar([{ kind: 'unknown' }])).toBeNull();
  });

  // Catches: "1 of 2 coins" beside a sum that also holds perpetuals' fees, or part of a coin it calls unknown.
  it('says how many coins a known part covers only when it is exactly their sum', () => {
    const coins = [{ kind: 'value', usd: '-0.15' }, { kind: 'unknown' }] as const;
    const figure = (known: string) => ({ kind: 'unknown', reason: 'cost_unknown', missing: [{ coin: 'HYPE' }], known }) as const;
    expect(knownPart(figure('-0.15'), coins)).toEqual({ usd: '-0.15', coins: { usd: '-0.15', known: 1, of: 2 } });
    expect(knownPart(figure('-0.2'), coins)).toEqual({ usd: '-0.2', coins: null });
    expect(knownPart({ kind: 'value', usd: '-0.2' }, coins)).toBeNull();
  });
});
