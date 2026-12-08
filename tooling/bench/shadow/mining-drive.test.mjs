import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quantile } from './mining-drive.mjs';

test('quantile is nearest rank, null for none', () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([5], 0.99), 5);
  const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(quantile(hundred, 0.5), 50);
  assert.equal(quantile(hundred, 0.99), 99);
  assert.equal(quantile(hundred, 1), 100);
});
