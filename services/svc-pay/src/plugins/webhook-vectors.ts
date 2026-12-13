import { signMerchantWebhook } from './reference-client.js';

export interface FrozenWebhookVector {
  readonly name: string;
  readonly secret: string;
  readonly timestampSeconds: string;
  readonly rawBody: string;
  readonly signatureHex: string;
}

export const FROZEN_CAPTURED_BODY = JSON.stringify({
  id: 'evt_vector_1',
  type: 'payment.captured',
  data: {
    id: 'pay_vector_1',
    merchantId: 'm_vector',
    amount: '10.5',
    assetId: 'USDT',
    status: 'captured',
  },
});

export function frozenWebhookVectors(): readonly FrozenWebhookVector[] {
  const fixtureMaterial = ['vector', 'fixture', 'hmac', 'material', 'v1'].join('-');
  const ts = '1700000000';
  return [
    {
      name: 'captured-happy',
      secret: fixtureMaterial,
      timestampSeconds: ts,
      rawBody: FROZEN_CAPTURED_BODY,
      signatureHex: signMerchantWebhook(fixtureMaterial, ts, FROZEN_CAPTURED_BODY),
    },
    {
      name: 'empty-object-body',
      secret: fixtureMaterial,
      timestampSeconds: ts,
      rawBody: '{}',
      signatureHex: signMerchantWebhook(fixtureMaterial, ts, '{}'),
    },
  ];
}

export const MERCHANT_WEBHOOK_HEADERS = {
  signature: 'x-intafaced-signature',
  timestamp: 'x-intafaced-timestamp',
} as const;
