import { formatAmount, parseAmount } from '../../../../shared/money';
import { draftId, keys, type OrderIntent, type VenuePreview } from '../../venue-api';
import type { ConvertPair } from '../../venue-convert-api';
import { useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { useSendReview, type ReviewCheck, type ReviewRead, type SendReview } from '../../venue/use-send-review';
import { over, times } from './math';
import type { LimitAsk, VenueConversion } from '../convert/venue-conversion';
import { venueConvertCopy } from '../convert/venue-convert-copy';

export type LimitConvertAsk = LimitAsk & { pair: Pick<ConvertPair, 'symbol' | 'base' | 'quote' | 'lotSize'> };
export type LimitConvertReview = {
  ask: LimitConvertAsk;
  size: string;
  cost: string;
  gets: string;
  priceNow: string | null;
  preview: VenuePreview;
  readAt: string;
};

export const fillsAtOnce = ({ preview }: LimitConvertReview): boolean => preview.role === 'taker';

export function sizeOf({ side, amount, price, pair }: LimitConvertAsk): bigint {
  if (side === 'sell') return parseAmount(amount);
  const most = over(parseAmount(amount), parseAmount(price)) ?? 0n;
  const lot = parseAmount(pair.lotSize);
  return lot > 0n ? (most / lot) * lot : most;
}

function reviewOf(ask: LimitConvertAsk, size: bigint, preview: VenuePreview, priceNow: string | null, readAt: string): LimitConvertReview {
  const cost = times(size, parseAmount(ask.price));
  const feesPaidIn = (asset: string) =>
    [preview.venueFee, preview.builderFee].reduce(
      (sum, fee) => (fee.known && fee.value.asset === asset ? sum + parseAmount(fee.value.amount) : sum),
      0n,
    );
  const net = (ask.side === 'buy' ? size : cost) - feesPaidIn(ask.to);
  return {
    ask,
    size: formatAmount(size),
    cost: formatAmount(cost),
    gets: formatAmount(net > 0n ? net : 0n),
    priceNow,
    preview,
    readAt,
  };
}

function termsOf(review: LimitConvertReview): string {
  const { size, preview } = review;
  return JSON.stringify([
    size,
    preview.role,
    preview.builderFeeBps ?? null,
    preview.rates ?? null,
    preview.venueFee.known,
    fillsAtOnce(review) ? null : [preview.venueFee, preview.builderFee],
  ]);
}

export function useLimitReview(owner: string, conversion: VenueConversion): SendReview<LimitConvertAsk, LimitConvertReview> {
  const { t } = venueConvertCopy.useCopy();
  const venue = useVenueApi();
  const connected = useWhenConnected(owner);

  async function read(ask: LimitConvertAsk): Promise<ReviewRead<LimitConvertReview>> {
    const size = sizeOf(ask);
    const intent: OrderIntent = {
      kind: 'place_order',
      symbol: ask.pair.symbol,
      side: ask.side,
      type: 'limit',
      amount: formatAmount(size),
      price: ask.price,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: keys.order(owner, ask.pair.symbol, draftId()),
      builderFee: null,
    };
    const [preview, best] = await Promise.all([connected(() => venue.preview(owner, intent)), venue.bestPrices(ask.pair.symbol)]);
    if (!preview.ok) return { ok: false, why: t('Limit unpriced', { detail: preview.message }) };
    const priceNow = best.ok ? (ask.side === 'buy' ? best.data.value.ask : best.data.value.bid) : null;
    return { ok: true, value: reviewOf(ask, size, preview.data.value, priceNow, preview.data.asOf) };
  }

  async function check(reviewed: LimitConvertReview): Promise<ReviewCheck> {
    const signer = conversion.orderSigner();
    if ('refusal' in signer) return { why: signer.refusal.message };
    const now = await read(reviewed.ask);
    if (!now.ok) return { why: now.why };
    return now.value && termsOf(now.value) === termsOf(reviewed) ? 'same' : 'changed';
  }

  return useSendReview({ scope: owner, read, check, send: ({ ask }) => conversion.placeLimit(ask), noAnswer: t('Limit no answer') });
}
