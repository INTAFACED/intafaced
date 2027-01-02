/** The coins in the trading account that can be sold there, each with the stop our service watches and the sale that waits nearest above. */
import { div, mul } from '@intafaced/money-math';
import { add, compare, dec, decOrNull, str, ZERO, type Scaled } from '../../../data/decimal';
import { canonical, priceStepOf, type VenueMarket, type VenueOrder, type VenueUp } from '../../../features/trade/plain';
import type { Danger, Exit, Holding, Known, Live, Owned } from '../../plug';
import * as account from '../account';
import { wayOutBps } from '../orders/so-far';
import { said, shown } from '../orders/words';
import { listing, venueStatus } from '../services';
import { has, live, LOADING, map, type Answer, type Get } from '../store';
import { downTo, ownRate } from './coin-figures';
import { sells, soldAt, stands, type CoinNow, type StopRow } from './coin-stops';

const STOPS_MS = 5_000;

export const stopsOf = account.own<readonly StopRow[]>(
  (one) => `next-coin-stops:${one}`,
  async (from, one, signal) => {
    const now = await from.spotOrders(one, signal);
    return now.ok ? { ok: true, data: { value: now.data.orders, asOf: new Date().toISOString() } } : now;
  },
  STOPS_MS,
);

/** The same read, under the same name, as the one the account's own figures use. */
export const tier = account.tier;
const UNKNOWN = { known: false } as const;
/** What the exchange takes of a coin that is bought or sold now, at this person's own level. The list for everybody doesn't say it. */
export function coinFee(row: VenueMarket | undefined, mine: ReturnType<typeof tier>): string | null {
  const own = has(mine) ? mine.value.account?.spot.takerFeeBps : undefined;
  const rate = ownRate(row?.takerFeeBps ?? UNKNOWN, row?.feeTerms, own ?? UNKNOWN);
  return rate.known ? rate.value : null;
}

type Balances = readonly { readonly asset: string; readonly total: string }[];
/** All there is of a coin, also what a sale that waits keeps aside. An account may keep its coins apart from what is behind its futures. */
export const totalOf = (balances: Balances, how: { readonly mode: string | null; readonly spot: Balances | null }, asset: string): Scaled =>
  dec((how.mode === 'standard' ? (how.spot ?? balances) : balances).find((one) => one.asset === asset)?.total ?? null) ?? ZERO;
/** What one of them cost, the fees of buying inside. Rounded up: a loss is never shown smaller than it is. */
export const costOf = (one: Pick<Holding, 'amount' | 'bought'> | undefined): Scaled | null => {
  const [cost, amount] = [dec(one?.bought?.cost ?? null), dec(one?.amount ?? null)];
  return cost === null || amount === null || amount <= ZERO ? null : div(cost, amount, 'ceil');
};
/** The sales of a coin that wait at a price, the nearest first. */
export const salesIn = (orders: readonly VenueOrder[], symbol: string): VenueOrder[] =>
  orders
    .filter((one) => one.symbol === symbol && one.side === 'sell' && one.type === 'limit' && !one.trigger)
    .sort((a, b) => compare(dec(a.price) ?? ZERO, dec(b.price) ?? ZERO));

export interface Read {
  /** The exchange's fee, in hundredths of a percent. */
  readonly fee: string | null;
  readonly has: Scaled;
  readonly bid: string | null;
  readonly cost: Scaled | null;
  readonly stops: readonly StopRow[] | null;
  readonly orders: readonly VenueOrder[] | null;
  readonly allowed: boolean | null;
  /** Whether they agreed to a fee of ours at all: a sale goes at that one. Null: that can't be read. */
  readonly agreed: boolean | null;
  /** The most of it they agreed to, where that is known. */
  readonly feeAgreed?: string | undefined;
}
/** What was read about one coin, as the stop needs it. */
export function nowOf(row: VenueMarket, up: VenueUp | null, read: Read): CoinNow {
  const target = salesIn(read.orders ?? [], row.symbol)[0]?.price;
  return {
    base: row.baseAsset,
    quote: row.quoteAsset,
    lot: row.lotSize,
    least: row.minOrderNotional ?? null,
    step: (at) => priceStepOf(row, at),
    bid: read.bid,
    has: read.has,
    bps:
      up && read.fee !== null
        ? wayOutBps(
            {
              market: { takerFeeBps: { known: true, value: read.fee } },
              status: up,
              feeAgreed: read.agreed ? read.feeAgreed : undefined,
            },
            'sale',
          )
        : null,
    cost: read.cost,
    stops: read.stops?.filter((one) => one.symbol === row.symbol) ?? null,
    target: target ? canonical(target) : null,
    allowed: read.allowed,
    agreed: read.agreed,
  };
}

/** What `glance` rests on for one market. */
export const coinRead =
  (holdings: Live<readonly Holding[]>, may: (get: Get, what: 'stops' | 'fee') => boolean | null, most: () => string | null = () => null) =>
  (get: Get, symbol: string): { row: VenueMarket; up: VenueUp | null; read: Omit<Read, 'bid'> } | { why: string } => {
    const row = get(listing).data?.value.find((one) => one.symbol === symbol);
    if (!row) return { why: 'Markets are still loading.' };
    const [balances, how] = [account.balances(get), account.mode(get)];
    const why = (one: Answer<unknown>) => ({ why: 'why' in one ? one.why : 'Your balance is still being read.' });
    if (!has(balances)) return why(balances);
    if (!has(how)) return why(how);
    const held = get(holdings);
    const mine = 'value' in held ? held.value.find((one) => one.where === 'trading' && one.asset === row.baseAsset) : undefined;
    return {
      row,
      up: get(venueStatus).up,
      read: {
        has: totalOf(balances.value, how.value, row.baseAsset),
        cost: costOf(mine),
        stops: account.orNull(stopsOf(get)),
        orders: account.orNull(account.openOrders(get)),
        allowed: may(get, 'stops'),
        agreed: may(get, 'fee'),
        feeAgreed: most() ?? undefined,
        fee: coinFee(row, tier(get)),
      },
    };
  };

const answer = <T>(one: Known<T>): Answer<T> =>
  one.is === 'loading'
    ? LOADING
    : one.is === 'unknown'
      ? { missing: 'unread', why: one.why }
      : { value: one.value, at: one.at, late: one.is === 'old' };

export function createOwned(holdings: Live<readonly Holding[]>): Live<readonly Owned[]> {
  return live(account.whose, (get) => {
    const [rows, listed] = [answer(get(holdings)), get(listing).data?.value];
    if (!listed) return LOADING;
    const { up } = get(venueStatus);
    const [stops, open, level] = [stopsOf(get), account.openOrders(get), tier(get)];
    // a coin can't be sold at no fee of ours, so who never agreed to one is asked for today's first and pays that
    const most = up?.builder ? (account.orNull(account.feeMost(get)) ?? undefined) : undefined;
    const feeAgreed = (dec(most ?? null) ?? ZERO) > ZERO ? most : undefined;
    return map(rows, (all) =>
      all.flatMap((one): Owned[] => {
        const row =
          one.where === 'trading' && !one.onItsWay
            ? listed.find((each) => each.kind === 'spot' && each.baseAsset === one.asset && each.quoteAsset === 'USDC')
            : undefined;
        const size = dec(one.amount) ?? ZERO;
        if (!row || size <= ZERO) return [];
        const now = nowOf(row, up, {
          has: size,
          bid: null,
          cost: costOf(one),
          stops: account.orNull(stops),
          orders: account.orNull(open),
          allowed: null,
          agreed: feeAgreed === undefined ? null : true,
          feeAgreed,
          fee: coinFee(row, level),
        });
        return [
          {
            market: row.symbol,
            asset: one.asset,
            size: one.amount,
            value: one.value,
            cost: decOrNull(now.cost),
            ...endsOf(
              size,
              now,
              salesIn(account.orNull(open) ?? [], row.symbol),
              up && row.makerFeeBps.known ? makerBps(row, up, feeAgreed) : null,
              one.bought?.at ?? null,
            ),
            stopsRead: !has(stops) ? 'unknown' : stops.late ? 'old' : 'known',
          },
        ];
      }),
    );
  });
}
/** A sale that waits pays the exchange its smaller fee, and ours as they agreed to it. */
const makerBps = (row: VenueMarket, up: VenueUp, feeAgreed: string | undefined): Scaled | null =>
  wayOutBps({ market: { ...row, takerFeeBps: row.makerFeeBps }, status: up, feeAgreed }, 'sale');

/** The stop and the target of a coin as every list shows them: of several the one the price meets first. */
export function endsOf(
  size: Scaled,
  now: Pick<CoinNow, 'stops' | 'lot' | 'least' | 'bps' | 'cost'>,
  sales: readonly VenueOrder[],
  makerRate: Scaled | null,
  /** Since when this coin is theirs. Null: not known. */ boughtAt: number | null = null,
): Pick<Owned, 'stop' | 'guards' | 'target' | 'failed' | 'sold'> {
  const whole = downTo(size, now.lot);
  const exit = (id: string, at: string, sold: Scaled, bps: Scaled | null): Exit => {
    const all = sold >= whole;
    const { made } = soldAt(sold, dec(at)!, { bps, cost: now.cost });
    return {
      orderId: id,
      trigger: canonical(at),
      result: all ? decOrNull(made) : null,
      open: decOrNull(made),
      ...(all || size <= ZERO ? {} : { covers: str(div(sold, size, 'floor')) }),
    };
  };
  const live = (now.stops ?? []).filter(stands).sort((a, b) => compare(dec(b.triggerPrice)!, dec(a.triggerPrice)!));
  const first = live[0];
  const sale = sales[0];
  const held = sales.reduce((sum, one) => add(sum, dec(one.remaining) ?? ZERO), ZERO);
  const last = [...(now.stops ?? [])]
    .filter((one) => one.side === 'sell' && one.triggerPrice !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  // However long ago it was set: it counts until another one stands, unless what it was for has been sold since and this was bought later.
  const rest = !!last && whole > ZERO && mul(whole, dec(last.triggerPrice!)!, 'ceil') >= (dec(now.least) ?? ZERO);
  const failed = !first && last?.status === 'failed' && rest && !(boughtAt !== null && boughtAt > Date.parse(last.createdAt));
  // Our service calls it fired only once the exchange has filled its sale. One with a limit may still wait there.
  const sold = (now.stops ?? []).filter((one) => one.side === 'sell' && one.status === 'fired' && one.kind === 'stop_market');
  return {
    guards: live.map((one) => ({ price: canonical(one.triggerPrice!), size: str(sells([one], whole)) })),
    stop: first ? exit(first.id, first.triggerPrice!, sells(live, whole), now.bps) : null,
    target: sale ? exit(account.orderId(sale), sale.price, held < whole ? held : whole, makerRate) : null,
    ...(failed ? { failed: { stop: canonical(last.triggerPrice!), words: last.failure ? said(last.failure) : '' } } : {}),
    ...(!first && sold.length > 0 ? { sold: { orders: sold.map((one) => one.id), rest } } : {}),
  };
}

/** A stop that was reached and didn't sell: they count on it, so it stands with what needs them, before everything else. The press sells it now. */
const failedOf = ({ asset, market, failed }: Owned): Danger[] =>
  failed
    ? [
        {
          kind: 'stop',
          market,
          title: `${asset} you own: its stop loss didn’t sell`,
          words:
            `Your stop loss on ${asset} at ${shown(failed.stop)} triggered and didn’t sell, so you still hold it. ${failed.words}`.trim(),
          cost: null,
          fix: { do: 'close', market, share: '1', kind: 'market' },
        },
      ]
    : [];
export const withFailed = (dangers: Live<readonly Danger[]>, owned: Live<readonly Owned[]>): Live<readonly Danger[]> =>
  live(account.whose, (get) => {
    const mine = get(owned);
    return map(answer(get(dangers)), (list) => ('value' in mine ? [...mine.value.flatMap(failedOf), ...list] : list));
  });
