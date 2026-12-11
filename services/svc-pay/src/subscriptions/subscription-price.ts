import type { Queryable } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { PayError } from '../payment-service.js';
import { lockActiveLivePrice } from '../catalog/price-lock.js';

export async function subscriptionPrice(tx: Queryable, merchantId: string, priceId: string, mandate: { id: string }): Promise<void> {
  const [terms] = await tx<Array<{ asset_id: string; amount: string; cadence: string }>>`
    SELECT asset_id, amount::text, cadence FROM pay.subscription_mandates WHERE id = ${mandate.id}`;
  const price = await lockActiveLivePrice(tx, merchantId, priceId);
  if (!terms) throw new PayError(`Price ${priceId} not found`, 'pay.price_not_found');
  const same =
    price.billing === 'monthly' &&
    price.kind === 'fixed' &&
    price.amount !== null &&
    terms.cadence === 'monthly' &&
    price.asset_id === terms.asset_id &&
    parseAmount(price.amount) === parseAmount(terms.amount);
  if (!same)
    throw new PayError(
      'A subscription starts on a monthly fixed price whose asset and amount are the monthly mandate’s. Nothing was written.',
      'pay.subscription_price_terms_differ',
    );
}
