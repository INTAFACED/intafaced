import { describe, expect, it } from 'vitest';
import { assertPrechargeNotifyUnpublished, recordPreChargeNotifyAttempt } from './mandate-product.js';

/**
 * Pre-charge notify: durable attempt or named skip. Invent notified:true
 * or charge-against-mandate still fail this suite.
 */

describe('pre-charge notify — attempt recorded, never pretend delivered', () => {




  it('a bare boolean true is not in-app delivery and is not a delivery claim', async () => {
    const bare = await recordPreChargeNotifyAttempt({
      notify: () => true,
      subscriptionId: 's',
      occurrence: 0,
      path: 'crypto_invoice',
      merchantId: 'm',
      customerId: 'c',
      amount: '1',
      assetId: 'USDT',
      idempotencyKey: 'k',
    });
    expect(bare.notifyStatus).toBe('attempted');
    expect(bare.notified).toBe(false);
    expect(bare.inAppDeliveryRowExists).toBe(false);
    expect(() => assertPrechargeNotifyUnpublished(bare)).not.toThrow();
  });

});
