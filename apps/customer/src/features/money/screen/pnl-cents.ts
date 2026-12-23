import type { Decimal } from '../../../data';
import { dec, str } from '../../../data/decimal';
import { marketCoin } from './deps';
import { PAGE, centsThatAddUp, rowThatAddsUp, type Line } from './cents';
import { plus, type CoinResult, type Part } from './pnl-desk-model';
import { addFigures, type AssetPnl, type LotBookSale, type PnlFigure, type PnlFigures } from './pnl-model';
import type { PerpBook, PerpOpen, perpFigures } from './pnl-perps';

export interface PnlAmounts {
  readonly figures: PnlFigures;
  readonly spot: PnlFigures;
  readonly perps: ReturnType<typeof perpFigures>;
  readonly spotFees: PnlFigure;
  readonly funding: Part;
  readonly assets: readonly AssetPnl[];
  readonly sales: readonly LotBookSale[];
  readonly book: PerpBook | null;
}

const minus = (usd: Decimal): Decimal => str(-(dec(usd) ?? 0n));

const amountOf = (figure: PnlFigure): Decimal | null =>
  figure.kind === 'value' ? figure.usd : figure.kind === 'unknown' ? (figure.known ?? null) : null;

/**
 * The amounts of Profit and loss as a person reads them: whole cents in which every total equals the parts beside it, and an
 * amount that stands in two places reads the same in both. The exact amounts stay as they are, for everything that calculates.
 *
 * All time and Realised are rounded as usual. What is closed is worked out first and alone, so that it never moves with the
 * price: Unrealised is what is left. A coin's total is the sum of its two amounts as written. In a row, what a holding is worth
 * follows from its cost and its result, and what a sale cost follows from what was received and its result.
 */
export function pnlCents({ figures, spot, perps, spotFees, funding, assets, sales, book }: PnlAmounts) {
  const paid = perps.fees.kind === 'value' ? minus(perps.fees.usd) : null;
  const realised: Line = { key: 'realised', from: PAGE, to: 'realised', usd: amountOf(figures.realised) };
  const line = (key: string, from: string, to: string, usd: Decimal | null): Line => ({ key, from, to, usd });
  const open = book?.open ?? [];
  const closed = book?.closed ?? [];
  const byCoin = (kind: 'realised' | 'unrealised', rows: readonly { coin: string; usd: Decimal | null }[]): Line[] => {
    const sums = new Map<string, Part>();
    for (const { coin, usd } of rows) if (usd !== null) sums.set(coin, plus(sums.get(coin) ?? { kind: 'none' }, { kind: 'value', usd }));
    return [...sums].flatMap(([coin, sum]) => (sum.kind === 'value' ? [line(`${kind}:${coin}`, `${kind}:${coin}`, PAGE, sum.usd)] : []));
  };
  const saleRows = sales.map((sale) => ({ coin: sale.assetId as string, usd: sale.counted === 'none' ? null : sale.realizedUsd }));
  const closedRows = closed.map((one) => ({ coin: marketCoin(one.symbol), usd: one.realisedUsd }));
  const assetRows = assets.map((one) => ({ coin: one.asset, usd: one.reason === 'not_counted' ? null : one.unrealisedUsd }));
  const openRows = open.map((one) => ({ coin: marketCoin(one.symbol), usd: one.unrealisedUsd }));

  const settled = centsThatAddUp([
    realised,
    line('closed', 'realised', 'closed', amountOf(addFigures(spot.realised, perps.closed))),
    line('perpFees', 'realised', 'fees', paid),
    line('funding', 'realised', PAGE, funding.kind === 'value' ? funding.usd : null),
    line('fees', PAGE, 'fees', amountOf(addFigures(spotFees, perps.fees))),
    line('spotFees', 'fees', PAGE, amountOf(spotFees)),
    line('closedSpot', 'closed', 'closedSpot', amountOf(spot.realised)),
    line('closedPerps', 'closed', 'closedPerps', amountOf(perps.closed)),
    ...byCoin('realised', [...saleRows, ...closedRows]),
    ...saleRows.map(({ coin, usd }, i) => line(`sale:${i}`, 'closedSpot', `realised:${coin}`, usd)),
    ...closedRows.map(({ coin, usd }, i) => line(`perp:${i}`, 'closedPerps', `realised:${coin}`, usd)),
  ]);
  const moving = centsThatAddUp([
    { ...realised, from: 'all', to: PAGE },
    line('all', PAGE, 'all', amountOf(figures.all)),
    line('unrealised', 'all', 'unrealised', amountOf(figures.unrealised)),
    line('openSpot', 'unrealised', 'openSpot', amountOf(spot.unrealised)),
    line('openPerps', 'unrealised', 'openPerps', amountOf(perps.unrealised)),
    ...byCoin('unrealised', [...assetRows, ...openRows]),
    ...assetRows.map(({ coin, usd }, i) => line(`asset:${i}`, 'openSpot', `unrealised:${coin}`, usd)),
    ...openRows.map(({ coin, usd }, i) => line(`open:${i}`, 'openPerps', `unrealised:${coin}`, usd)),
  ]);
  const cents = new Map([...moving, ...settled]);
  const paidCents = cents.get('perpFees');
  if (paidCents !== undefined) cents.set('perpFeesPaid', minus(paidCents));

  const usd = (key: string, exact: Decimal): Decimal => cents.get(key) ?? exact;
  const part = (key: string, exact: Part): Part =>
    exact.kind === 'value'
      ? { ...exact, usd: usd(key, exact.usd) }
      : exact.kind === 'unknown' && exact.known !== undefined
        ? { ...exact, known: { ...exact.known, usd: usd(key, exact.known.usd) } }
        : exact;
  const figure = (key: string, exact: PnlFigure): PnlFigure =>
    exact.kind === 'value'
      ? { ...exact, usd: usd(key, exact.usd) }
      : exact.kind === 'unknown' && exact.known !== undefined
        ? { ...exact, known: usd(key, exact.known) }
        : exact;
  const { trade } = figures.last;
  const lastSale = trade?.kind === 'sale' ? sales.findIndex((sale) => sale.assetId === trade.assetId && sale.disposedAt === trade.at) : -1;
  return {
    usd,
    part,
    figure,
    figures: {
      ...figures,
      all: figure('all', figures.all),
      realised: figure('realised', figures.realised),
      unrealised: figure('unrealised', figures.unrealised),
      last: { ...figures.last, figure: figure(`sale:${lastSale}`, figures.last.figure) },
    },
    coin: (coin: CoinResult): CoinResult => {
      const own = part(`realised:${coin.coin}`, coin.realised);
      const held = part(`unrealised:${coin.coin}`, coin.unrealised);
      return { ...coin, realised: own, unrealised: held, total: plus(own, held) };
    },
    assets: assets.map((one, i): AssetPnl => {
      if (one.unrealisedUsd === null) return one;
      const unrealisedUsd = usd(`asset:${i}`, one.unrealisedUsd);
      const row = rowThatAddsUp({ given: one.costUsd, result: one.unrealisedUsd, other: one.valueUsd }, unrealisedUsd);
      return { ...one, unrealisedUsd, costUsd: row.given, valueUsd: row.other };
    }),
    sales: sales.map((one, i): LotBookSale => {
      if (one.realizedUsd === null) return one;
      const realizedUsd = usd(`sale:${i}`, one.realizedUsd);
      const row = rowThatAddsUp({ given: one.proceedsUsd, result: minus(one.realizedUsd), other: one.costUsd }, minus(realizedUsd));
      return { ...one, realizedUsd, proceedsUsd: row.given, costUsd: row.other };
    }),
    open: open.map((one, i): PerpOpen => {
      const unrealisedUsd = usd(`open:${i}`, one.unrealisedUsd);
      const gain = (result: Decimal) => (one.side === 'long' ? result : minus(result));
      const row = rowThatAddsUp({ given: one.costUsd, result: gain(one.unrealisedUsd), other: one.worthUsd }, gain(unrealisedUsd));
      return { ...one, unrealisedUsd, costUsd: row.given, worthUsd: row.other };
    }),
    closed: closed.map((one, i) => ({ ...one, realisedUsd: usd(`perp:${i}`, one.realisedUsd) })),
  };
}
