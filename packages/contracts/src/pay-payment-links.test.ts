import { describe, expect, it } from 'vitest';
import { payCreateLinkInputSchema } from './pay-payment-links.js';

const merchantId = '11111111-1111-4111-8111-111111111111';

describe('payment link contracts', () => {
  it('accepts a create with an idempotency key and refuses a JSON-number amount', () => {
    expect(
      payCreateLinkInputSchema.parse({
        merchantId,
        label: 'Invoice',
        idempotencyKey: 'link:invoice:1',
      }),
    ).toMatchObject({ label: 'Invoice', idempotencyKey: 'link:invoice:1' });
    expect(payCreateLinkInputSchema.safeParse({ merchantId, label: 'Invoice', amount: 10 }).success).toBe(false);
    expect(payCreateLinkInputSchema.safeParse({ merchantId, label: 'Invoice', extra: true }).success).toBe(false);
  });
});
