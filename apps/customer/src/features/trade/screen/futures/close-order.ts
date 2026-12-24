import { isRecord } from '@intafaced/contracts/guards';
import { draftId, keys, type OrderIntent, type VenueApi, type VenueMarket, type VenuePosition } from '../../venue-api';
import { answerIsYoungerThan, readSnapshot } from '../../venue/shared-read';
import { closeMarketPrice, closeWorstPrice } from './close-prices';

const BEST_PRICES_MAX_MS = 3_000;
const LIVE_BEST_MAX_AGE_MS = 1_000;

type BestAnswer = Extract<Awaited<ReturnType<VenueApi['bestPrices']>>, { ok: true }>['data'];

function liveBestFor(symbol: string): BestAnswer | null {
  const snap = readSnapshot(`best:${symbol}`);
  if (snap.live !== true || !isRecord(snap.data)) return null;
  const { venueId, asOf, value, slippageCapBps } = snap.data;
  if (typeof venueId !== 'string' || typeof asOf !== 'string' || !isRecord(value) || value.symbol !== symbol || !isRecord(slippageCapBps))
    return null;
  if (typeof value.bid !== 'string' || typeof value.ask !== 'string') return null;
  const candidate: BestAnswer = {
    venueId,
    asOf,
    value: { symbol, bid: value.bid, ask: value.ask },
    slippageCapBps:
      slippageCapBps.known === true && typeof slippageCapBps.value === 'string'
        ? { known: true, value: slippageCapBps.value }
        : { known: false },
  };
  return answerIsYoungerThan(candidate, LIVE_BEST_MAX_AGE_MS) ? candidate : null;
}

/** The reduce-only order that closes this much of a position now, at the market where the venue has market orders. */
export async function closeOrder(
  venue: Pick<VenueApi, 'bestPrices'>,
  {
    owner,
    position,
    market,
    amount,
    closeSlippageBps,
  }: {
    owner: string;
    position: VenuePosition;
    market: VenueMarket;
    amount: string;
    closeSlippageBps: number | null;
  },
): Promise<OrderIntent> {
  const type = market.orderTypes.includes('market') ? 'market' : 'limit';
  const freshLive = type === 'market' ? liveBestFor(position.symbol) : null;
  const best =
    type === 'market'
      ? freshLive
        ? { ok: true as const, data: freshLive }
        : await venue.bestPrices(position.symbol, AbortSignal.timeout(BEST_PRICES_MAX_MS)).catch(() => null)
      : null;
  return {
    kind: 'place_order',
    symbol: position.symbol,
    side: position.side === 'long' ? 'sell' : 'buy',
    type,
    amount,
    price:
      type === 'market'
        ? closeMarketPrice(position, market.tickSize, best?.ok ? best.data : null, closeSlippageBps)
        : closeWorstPrice(position, market.tickSize, closeSlippageBps),
    timeInForce: 'IOC',
    reduceOnly: true,
    clientOrderKey: keys.close(owner, position.symbol, draftId()),
    builderFee: null,
  };
}
