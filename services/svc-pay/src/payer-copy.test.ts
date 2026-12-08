import { describe, expect, it } from 'vitest';
import { resolvePayerCopy } from './payer-copy.js';

describe('payer-visible copy resolves @intafaced/i18n keys', () => {
  /**
   * Missing key → the dotted key name, never invented English.
   * Catalog is not edited here; a pay-specific key that is not on tip must not
   * grow a sentence in this service.
   */
  it('unknown key does not invent copy', () => {
    const missing = 'pay.invoice.no_such_key';
    const rendered = resolvePayerCopy(missing);
    expect(rendered).toBe(missing);
    expect(rendered.toLowerCase()).not.toMatch(/\b(sorry|please|unable|try again|payment failed)\b/);
    expect(resolvePayerCopy('pay.checkout.invented.refusal')).toBe('pay.checkout.invented.refusal');
  });
});
