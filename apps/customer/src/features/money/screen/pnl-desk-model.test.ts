import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { dec, str, sumOf } from '../../../data/decimal';
import { marketCoin, num } from './deps';
import { pnlCents } from './pnl-cents';
import { coinResults, fundingTotal, knownPart, knownSoFar, partOfFigure, plus, type Part } from './pnl-desk-model';
import { addFigures, type AssetPnl, type LotBookSale, type PnlFigure, type PnlFigures } from './pnl-model';
import { perpBook, perpFigures, withPerps } from './pnl-perps';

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

const CENT = 10n ** 16n;
/** Amounts to 4 decimals, the same ones on every run. */
function amounts(seed: number) {
  let at = seed;
  const next = (below: number) => (at = (at * 48_271) % 2_147_483_647) % below;
  return { next, usd: (cents = 300) => str(BigInt(next(cents * 200) - cents * 100) * 10n ** 14n) };
}
const value = (usd: string | null): PnlFigure => (usd === null ? { kind: 'none', reason: 'no_trades' } : { kind: 'value', usd });
const total = (all: readonly string[]) => (all.length === 0 ? null : str(sumOf(all.map((usd) => dec(usd)!))));

const AT = '2026-12-23T01:00:00.000Z';
const SALE: LotBookSale = {
  kind: 'sale',
  counted: 'all',
  method: 'FIFO',
  methodSource: 'default',
  pickedLotId: null,
  assetId: asAssetId('BTC'),
  txId: 't',
  disposedAt: AT,
  qty: '1',
  unmatchedQty: '0',
  proceedsUsd: null,
  costUsd: null,
  realizedUsd: null,
  matches: [],
};
const HELD: AssetPnl = {
  asset: 'BTC',
  knownQty: '1',
  otherQty: '0',
  uncountedQty: '0',
  costUsd: null,
  avgPriceUsd: null,
  valueUsd: null,
  unrealisedUsd: null,
  unrealisedRatio: null,
  reason: null,
};
const FILL = { side: 'sell' as const, builderFee: '0.0001', feeAsset: 'USDC', filledAt: AT };
const POSITION = { size: '1', entryPrice: '1', leverageBps: 10_000 };

function page(seed: number, price = seed) {
  const { next, usd } = amounts(seed);
  const moves = amounts(price + 7);
  const coins = ['BTC', 'ETH', 'SOL', 'DOGE'].slice(0, 1 + next(4));
  const some = <T>(most: number, one: (coin: string) => T) => Array.from({ length: next(most) }, () => one(coins[next(coins.length)]!));
  const paid = () => usd().replace('-', '');
  // What is worth something or was received, down to nearly nothing, and what it cost.
  const row = (draw: (below: number) => number, result: string) => {
    const worth = BigInt(draw(draw(2) * 9_000_000 + 100)) * 10n ** 14n;
    const cost = worth - dec(result)!;
    return cost < 0n ? { worth: str(worth - cost), cost: '0' } : { worth: str(worth), cost: str(cost) };
  };
  const sales = some(6, (coin) => {
    const realizedUsd = usd();
    const { worth, cost } = row(next, realizedUsd);
    return { ...SALE, assetId: asAssetId(coin), realizedUsd, proceedsUsd: worth, costUsd: cost };
  });
  const assets = some(4, (asset) => {
    const unrealisedUsd = moves.usd();
    const { worth, cost } = row(moves.next, unrealisedUsd);
    return { ...HELD, asset, unrealisedUsd, valueUsd: worth, costUsd: cost };
  });
  const fills = some(9, (coin) => ({
    ...FILL,
    fillId: String(next(1e9)),
    symbol: `${coin}-PERP`,
    venueFee: paid(),
    realisedPnl: usd(),
  }));
  const positions = some(4, (coin) => ({
    ...POSITION,
    side: moves.next(2) === 0 ? ('long' as const) : ('short' as const),
    symbol: `${coin}-PERP`,
    markPrice: str(BigInt(4_000_000 + moves.next(9_000_000)) * 10n ** 14n),
    unrealisedPnl: moves.usd(),
  }));
  const book = perpBook(positions, fills, new Set(fills.map((f) => f.symbol)));
  const funding = { kind: 'value' as const, usd: usd(5) };
  const perps = perpFigures('read', book, funding);
  const realised = value(total(sales.map((s) => s.realizedUsd)));
  const unrealised = value(total(assets.map((a) => a.unrealisedUsd)));
  const spot: PnlFigures = {
    realised,
    unrealised,
    all: addFigures(realised, unrealised),
    day: value(null),
    last: { trade: null, figure: value(null) },
  };
  const spotFees = value(paid());
  const figures = withPerps(spot, perps);
  const made = coinResults({
    assets,
    sales,
    perpsOpen: book.open.map((p) => ({ coin: marketCoin(p.symbol), unrealisedUsd: p.unrealisedUsd })),
    perpsClosed: book.closed.map((c) => ({ coin: marketCoin(c.symbol), realisedUsd: c.realisedUsd })),
  });
  const cents = pnlCents({ figures, spot, perps, spotFees, funding, assets, sales, book });
  return { figures, spot, perps, funding, book, assets, sales, made, cents };
}
/** What a person reads, in whole cents: "<$0.01" adds nothing. */
const read = (text: string) => (text.includes('<') ? 0n : BigInt(text.replace(/[^\d−]/gu, '').replace('−', '-')));
const readUsd = (usd: string) => read(num.moneyChange(usd));
const readFigure = (figure: PnlFigure) => (figure.kind === 'value' ? readUsd(figure.usd) : 0n);
const readPart = (part: Part) => (part.kind === 'value' ? readUsd(part.usd) : 0n);

describe('the cents on Profit and loss', () => {
  // Catches: a total that is a cent away from the parts beside it (#16829), for losses, gains and several markets. Each amount
  // is right by itself, so no type, and no test of one amount, sees that together they don't add up.
  it('writes every total as the sum of the parts beside it, each less than a cent from the exact amount', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { figures, spot, perps, funding, book, assets, sales, made, cents } = page(seed);
      const shown = cents.figures;
      const near = (written: string, exact: string) => {
        const [is, was] = [dec(written)!, dec(exact)!];
        expect(is - was < CENT && was - is < CENT, `${seed}: ${exact} written as ${written}`).toBe(true);
        expect(is === 0n ? was : is > 0n === was > 0n || was === 0n, `${seed}: ${exact} written as ${written}`).toBeTruthy();
      };
      const closed =
        readPart(cents.part('closedSpot', partOfFigure(spot.realised))) + readPart(cents.part('closedPerps', partOfFigure(perps.closed)));
      const paid = perps.fees.kind === 'value' ? readUsd(cents.usd('perpFeesPaid', perps.fees.usd)) : 0n;
      const spotOpen = readPart(cents.part('openSpot', partOfFigure(spot.unrealised)));
      const perpsOpen = readPart(cents.part('openPerps', partOfFigure(perps.unrealised)));
      const sum = (rows: readonly (string | null)[]) => rows.reduce((a, usd) => a + readUsd(usd!), 0n);

      expect(readFigure(shown.realised) + readFigure(shown.unrealised), `${seed}: all time`).toBe(readFigure(shown.all));
      expect(spotOpen + perpsOpen, `${seed}: unrealised`).toBe(readFigure(shown.unrealised));
      if (book.any) expect(closed - paid + readPart(cents.part('funding', funding)), `${seed}: realised`).toBe(readFigure(shown.realised));
      expect(sum(cents.assets.map((a) => a.unrealisedUsd)), `${seed}: coins held`).toBe(spotOpen);
      expect(sum(cents.open.map((p) => p.unrealisedUsd)), `${seed}: open positions`).toBe(perpsOpen);
      expect(sum([...cents.sales.map((s) => s.realizedUsd), ...cents.closed.map((c) => c.realisedUsd)]), `${seed}: closed`).toBe(closed);
      const coins = made.map(cents.coin);
      for (const coin of coins)
        expect(readPart(coin.realised) + readPart(coin.unrealised), `${seed}: ${coin.coin}`).toBe(readPart(coin.total));
      expect(
        coins.reduce((a, coin) => a + readPart(coin.realised), 0n),
        `${seed}: coins realised`,
      ).toBe(closed);
      expect(
        coins.reduce((a, coin) => a + readPart(coin.unrealised), 0n),
        `${seed}: coins unrealised`,
      ).toBe(spotOpen + perpsOpen);

      for (const key of ['all', 'realised'] as const)
        if (figures[key].kind === 'value') expect(readFigure(shown[key]), `${seed}: ${key}`).toBe(readFigure(figures[key]));
      if (figures.unrealised.kind === 'value' && shown.unrealised.kind === 'value') near(shown.unrealised.usd, figures.unrealised.usd);
      cents.open.forEach((p, i) => near(p.unrealisedUsd, book.open[i]!.unrealisedUsd));
      cents.closed.forEach((c, i) => near(c.realisedUsd, book.closed[i]!.realisedUsd));
      cents.assets.forEach((a, i) => near(a.unrealisedUsd!, assets[i]!.unrealisedUsd!));
      cents.sales.forEach((s, i) => near(s.realizedUsd!, sales[i]!.realizedUsd!));
    }
  });

  // Catches: a result that takes a cent for the sums of the page and no longer is what its own row makes: Worth now less Cost,
  // or Received less Cost (#16829, seen on the beta). The sums above hold just as well with such a row.
  it('writes every row as cost and result that make its worth, also for a short and for next to nothing', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const { cents, assets, sales, book } = page(seed);
      const row = (from: string, less: string, result: string, exact: readonly [string, string]) => {
        expect(readUsd(from) - readUsd(less), `${seed}: ${from} less ${less}`).toBe(readUsd(result));
        for (const [i, usd] of [from, less].entries()) {
          const off = dec(usd)! - dec(exact[i]!)!;
          expect(dec(usd)! >= 0n && off * 2n < 3n * CENT && off * -2n < 3n * CENT, `${seed}: ${exact[i]} written as ${usd}`).toBe(true);
        }
      };
      cents.assets.forEach((a, i) => row(a.valueUsd!, a.costUsd!, a.unrealisedUsd!, [assets[i]!.valueUsd!, assets[i]!.costUsd!]));
      cents.sales.forEach((s, i) => row(s.proceedsUsd!, s.costUsd!, s.realizedUsd!, [sales[i]!.proceedsUsd, sales[i]!.costUsd]));
      cents.open.forEach((p, i) => {
        const [worth, cost] = [book.open[i]!.worthUsd!, book.open[i]!.costUsd!];
        if (p.side === 'long') row(p.worthUsd!, p.costUsd!, p.unrealisedUsd, [worth, cost]);
        else row(p.costUsd!, p.worthUsd!, p.unrealisedUsd, [cost, worth]);
      });
    }
  });

  // Catches: Cost taken from the entry price as the exchange reports it, which is rounded: 0.39 USDC off here, so cost and
  // result don't make the worth. Both are amounts of the same position, so no type tells them apart.
  it('takes the cost of a position from its exact worth and result', () => {
    const sui = { ...POSITION, side: 'long' as const, symbol: 'SUI-PERP', size: '65564', entryPrice: '0.69322' };
    const [open] = perpBook([{ ...sui, markPrice: '0.66253', unrealisedPnl: '-2012.553223' }], [], new Set()).open;
    expect(open).toMatchObject({ worthUsd: '43438.11692', costUsd: '45450.670143' });
  });

  // Catches: the result of a closed trade that changes by a cent whenever the price of an open position moves.
  it('leaves what is closed as it is when a price moves', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const [before, after] = [page(seed), page(seed, seed + 1000)];
      expect(after.cents.closed).toEqual(before.cents.closed);
      expect(after.cents.sales).toEqual(before.cents.sales);
      expect(after.cents.figures.realised).toEqual(before.cents.figures.realised);
    }
  });
});
