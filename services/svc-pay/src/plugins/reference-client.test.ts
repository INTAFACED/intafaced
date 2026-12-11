import { describe, expect, it } from 'vitest';
import { buildSignedHeaders } from '../merchant-webhooks.js';
import { verifyMerchantWebhook } from './reference-client.js';
import { frozenWebhookVectors, MERCHANT_WEBHOOK_HEADERS } from './webhook-vectors.js';


describe('pay.plugins — TypeScript reference client', () => {








  it('documents header names merchants must verify', () => {
    expect(MERCHANT_WEBHOOK_HEADERS.signature).toBe('x-intafaced-signature');
    expect(MERCHANT_WEBHOOK_HEADERS.timestamp).toBe('x-intafaced-timestamp');
    const v = frozenWebhookVectors()[0]!;
    const sent = buildSignedHeaders(v.secret, v.timestampSeconds, v.rawBody);
    expect(sent[MERCHANT_WEBHOOK_HEADERS.timestamp]).toBe(v.timestampSeconds);
    expect(sent[MERCHANT_WEBHOOK_HEADERS.signature]).toBe(v.signatureHex);
    expect(
      verifyMerchantWebhook({
        secret: v.secret,
        rawBody: v.rawBody,
        signatureHex: sent[MERCHANT_WEBHOOK_HEADERS.signature]!,
        timestampSeconds: sent[MERCHANT_WEBHOOK_HEADERS.timestamp]!,
        now: new Date(Number(v.timestampSeconds) * 1000),
        toleranceSeconds: 300,
      }),
    ).toBe(true);
  });

});
