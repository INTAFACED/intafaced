import 'server-only';
import type { TradeCtx } from './edge';
import { feeCellFor, type EffectiveFees } from './fees-model';
import { seededQtyShares, tallyOrders, type MarketRowView } from './markets-model';
import type { Outcome } from './outcome';
import {
  readEffectiveFees,
  readLifecycle,
  readMarkets,
  readOpenOrders,
  type AdminOrderRow,
  type LifecycleRow,
  type MarketRow,
} from './reads';

export const ORDER_READ_LIMIT = 500;
const LIFECYCLE_CAP = 60;
const LIFECYCLE_PARALLEL = 8;

async function pool<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i] as T);
    }
  });
  await Promise.all(lanes);
  return out;
}

export interface MarketsBundle {
  readonly markets: Outcome<readonly MarketRow[]>;
  readonly orders: Outcome<readonly AdminOrderRow[]>;
  readonly fees: Outcome<EffectiveFees>;
  readonly views: readonly MarketRowView[];
  readonly lifecycleCapped: boolean;
}

export async function loadMarkets(ctx: TradeCtx): Promise<MarketsBundle> {
  const [markets, orders, fees] = await Promise.all([readMarkets(ctx), readOpenOrders(ctx, ORDER_READ_LIMIT), readEffectiveFees(ctx)]);
  if (markets.kind !== 'ok') return { markets, orders, fees, views: [], lifecycleCapped: false };
  const rows = markets.data;
  const toRead = rows.slice(0, LIFECYCLE_CAP);
  const lifecycles = await pool(toRead, LIFECYCLE_PARALLEL, (m) => readLifecycle(ctx, m.symbol));
  const tally = orders.kind === 'ok' ? tallyOrders(orders.data) : null;
  const shares = orders.kind === 'ok' && orders.data.length < ORDER_READ_LIMIT ? seededQtyShares(orders.data) : null;
  const views = rows.map((market, i): MarketRowView => ({
    market,
    lifecycle: (lifecycles[i] as Outcome<LifecycleRow> | undefined) ?? null,
    orders: tally ? (tally.get(market.symbol) ?? { open: 0, seeded: 0, held: 0 }) : null,
    fee: feeCellFor(fees, market.symbol),
    ...(orders.kind === 'ok' ? { seededShare: shares ? (shares.get(market.symbol) ?? null) : null } : {}),
  }));
  return { markets, orders, fees, views, lifecycleCapped: rows.length > LIFECYCLE_CAP };
}
