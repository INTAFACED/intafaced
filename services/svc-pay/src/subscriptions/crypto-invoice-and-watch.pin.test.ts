import { describe, expect, it } from 'vitest';
import { PayError } from '../payment-service.js';
import { mandateChargeDisposition, pathOpensMoney } from './mandate-product.js';

describe('crypto recurring stays invoice-and-watch', () => {
  it('invented pull names refuse — they do not silently open a crypto invoice', () => {
    for (const invented of ['pull', 'crypto_pull', 'onchain_pull', 'approve', 'allowance'] as const) {
      expect(() => mandateChargeDisposition(invented)).toThrow(PayError);
      expect(() => pathOpensMoney(invented)).toThrow(PayError);
    }
  });
});
