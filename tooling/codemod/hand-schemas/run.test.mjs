import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { homeOf } from './run.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);
const APP = 'apps/customer/src';

test('a file moves to one contracts home named from its path, features/ dropped', () => {
  assert.equal(homeOf(join(REPO, APP, 'features/pay/schemas.ts')), 'customer-pay-schemas');
  assert.equal(homeOf(join(REPO, APP, 'features/quant/LiveRun.tsx')), 'customer-quant-liverun');
  assert.equal(homeOf(join(REPO, APP, 'screens/charts/owner-values.ts')), 'customer-screens-charts-owner-values');
});
