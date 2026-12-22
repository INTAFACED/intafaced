import { COOL_DOWN_GET } from '@intafaced/contracts/trade-cool-down-procedures';
import { DAILY_LOSS_GET } from '@intafaced/contracts/trade-daily-loss-procedures';
import { compare, dec, ZERO } from '../../../data/decimal';
import type {
  VenueAccountSummary,
  VenueApi,
  VenueBestPrices,
  VenueLeverage,
  VenueMarket,
  VenueOrder,
  VenuePosition,
  VenueUp,
} from '../../../features/trade/plain';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { OwedExit } from './guards';
import { refusedAs, type Refusal } from './words';

/** No market order on a price older than this. */
export const PRICE_LIVES_MS = 15_000;

/** Everything a decision about one market rests on, read from the exchange itself and from our own service. */
export interface Facts {
  readonly owner: string;
  readonly status: VenueUp;
  readonly market: VenueMarket;
  /** Null when it can't be read, and when it is too old to trade on. */
  readonly best: VenueBestPrices | null;
  /** How far past the best price a market order may go. Null: not known, so no market order. */
  readonly capBps: string | null;
  readonly positions: readonly VenuePosition[];
  readonly orders: readonly VenueOrder[];
  /** Stops and targets our engine still owes a position. Null: not known. */
  readonly owed: readonly OwedExit[] | null;
  readonly summary: VenueAccountSummary | null;
  readonly leverage: VenueLeverage | null;
  /** The day's loss limit is reached, or a pause after a loss still runs: no new position. */
  readonly pausedUntil: { readonly why: 'daily loss' | 'pause'; readonly until: string } | null;
  /** Our engine may set a stop on each part of an order that fills in parts. */
  readonly stopsAllowed: boolean;
  /** Our fee is approved, or there is none. */
  readonly feeAllowed: boolean;
  readonly at: number;
}

export const positionIn = (f: Facts): VenuePosition | null => f.positions.find((p) => p.symbol === f.market.symbol) ?? null;

type Read = Pick<
  VenueApi,
  'markets' | 'bestPrices' | 'positions' | 'openOrders' | 'entryExits' | 'accountSummary' | 'leverage' | 'protectionAgent' | 'builderFeeApproval'
>;

const valueOf = <T>(answer: ApiResult<{ value: T }>): T | null => (answer.ok ? answer.data.value : null);

/**
 * All of it at once, so that a review and the check just before sending judge one moment. What a decision can't do without
 * refuses when it can't be read; the rest is null, and the rule that needs it says so.
 */
export async function readFacts(
  { venue, api, status, owner }: { venue: Read; api: Pick<ApiClient, 'call'>; status: VenueUp; owner: string },
  symbol: string,
): Promise<{ ok: true; facts: Facts } | { ok: false; refusal: Refusal }> {
  const [markets, best, positions, orders, owed, summary, leverage, agent, fee, loss, pause] = await Promise.all([
    venue.markets(),
    venue.bestPrices(symbol),
    venue.positions(owner),
    venue.openOrders(owner),
    venue.entryExits(owner),
    venue.accountSummary(owner),
    venue.leverage(owner, symbol),
    venue.protectionAgent(owner),
    status.builder ? venue.builderFeeApproval(owner) : null,
    api.call(DAILY_LOSS_GET, { owner }),
    api.call(COOL_DOWN_GET, { owner }),
  ]);
  for (const needed of [markets, positions, orders]) if (!needed.ok) return { ok: false, refusal: refusedAs(needed) };
  const market = valueOf(markets)?.find((one) => one.symbol === symbol);
  if (!market) return { ok: false, refusal: { refused: 'next.market_unknown', words: `The exchange doesn't list ${symbol}.` } };
  // Ages are told apart by the exchange's clock alone: this computer's clock may be wrong.
  const newest = Math.max(...[best, positions, orders].map((one) => (one.ok ? Date.parse(one.data.asOf) : 0)));
  const alive = best.ok && best.data.value.symbol === symbol && newest - Date.parse(best.data.asOf) < PRICE_LIVES_MS;
  const today = loss.ok ? loss.data.today : null;
  const cooling = pause.ok ? pause.data.cooling : null;
  return {
    ok: true,
    facts: {
      owner,
      status,
      market,
      best: alive ? best.data.value : null,
      capBps: best.ok && best.data.slippageCapBps.known ? best.data.slippageCapBps.value : null,
      positions: valueOf(positions) ?? [],
      orders: valueOf(orders) ?? [],
      owed: owed.ok ? owed.data.exits : null,
      summary: valueOf(summary),
      leverage: valueOf(leverage),
      pausedUntil: today?.reached
        ? { why: 'daily loss', until: today.resetsAt }
        : cooling
          ? { why: 'pause', until: cooling.endsAt }
          : null,
      stopsAllowed: agent.ok && agent.data.approved,
      feeAllowed: status.builder === null || (fee !== null && fee.ok && compare(dec(fee.data.value) ?? ZERO, dec(status.builder.feeBps) ?? ZERO) >= 0),
      at: Date.now(),
    },
  };
}
