import type { Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { lockActiveLivePrice } from './catalog/price-lock.js';
import { PayError } from './payment-service/internal.js';

export async function linkPrice(
  tx: Queryable,
  merchantId: string,
  priceId: string,
  sent: { amount?: Amount | undefined; currency?: string | undefined },
): Promise<{ amount: Amount; currency: string }> {
  const price = await lockActiveLivePrice(tx, merchantId, priceId);
  if (price.billing !== 'one_time' || price.kind !== 'fixed' || price.amount === null)
    throw new PayError('A payment link sells a one-time fixed price. Nothing was written.', 'pay.link_price_not_one_time');
  const amount = parseAmount(price.amount);
  if ((sent.amount !== undefined && sent.amount !== amount) || (sent.currency !== undefined && sent.currency !== price.asset_id))
    throw new PayError(
      `The link's amount and asset must be its price's (${formatAmount(amount)} ${price.asset_id}). Nothing was written.`,
      'pay.link_price_terms_differ',
    );
  return { amount, currency: price.asset_id };
}
