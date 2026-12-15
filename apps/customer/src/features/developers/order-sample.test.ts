import { expect, it } from 'vitest';
import { SAMPLE_LANGUAGES, orderSample } from './order-sample';

// Catches: an order sample reading a variable the downloaded API key file does not define, so a fresh key's first order crashes before it is sent; the names sit inside sample text, so types and lint pass it.
it.each(SAMPLE_LANGUAGES)('the %s order sample reads the key and signing secret by the names in the downloaded key file', (language) => {
  const names = orderSample(language, 'https://example.test').match(/INTAFACED_[A-Z_]+/g);
  expect(new Set(names)).toEqual(new Set(['INTAFACED_API_KEY', 'INTAFACED_API_SIGNING_SECRET']));
});
