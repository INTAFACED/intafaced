import { expect, it } from 'vitest';
import { keyOf } from './resource-key';

it('keys values by value and objects by identity', () => {
  const client = {};
  expect(keyOf(client, 'en', 1)).toBe(keyOf(client, 'en', 1));
  expect(keyOf(client, 'en')).not.toBe(keyOf({}, 'en'));
  expect(keyOf(client, 'en')).not.toBe(keyOf(client, 'fr'));
  expect(keyOf(null)).not.toBe(keyOf('null'));
  expect(keyOf(1)).not.toBe(keyOf('1'));
  expect(keyOf()).toBe('');
});
