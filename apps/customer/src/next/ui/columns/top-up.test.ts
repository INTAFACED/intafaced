import { expect, it } from 'vitest';
import { defaultTopUpEach } from './top-up.ts';

// Catches: negative pre-filled auto top-up amount (`each` and `most`) when an isolated position has negative posted
// margin after profit withdrawal; types, lint and existing tests do not exercise `p.margin <= 0`.
it('never suggests a negative top-up amount when posted margin is zero or negative', () => {
  expect(defaultTopUpEach('200', '250')).toBe('50');
  expect(defaultTopUpEach('20', '25')).toBe('5');
  expect(defaultTopUpEach('-125', '375')).toBe('94');
  expect(defaultTopUpEach('-125', '0')).toBe('');
  expect(defaultTopUpEach('-125', '-10')).toBe('');
  expect(defaultTopUpEach('0', '0')).toBe('');
});
