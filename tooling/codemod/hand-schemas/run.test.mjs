// The hand-schemas move's own pieces (the move itself is proven by its run: `node tooling/codemod/hand-schemas/run.mjs`
// prints `0 copies moved` on a checkout it has already run on). A -stored sibling that called a service would come back
// under garden/no-hand-schema, which judges every file that calls one.
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { homeOf } from './run.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);
const APP = 'apps/customer/src';

test('a file moves to one contracts home named from its path, features/ dropped', () => {
  assert.equal(homeOf(join(REPO, APP, 'features/pay/schemas.ts')), 'customer-pay-schemas');
  assert.equal(homeOf(join(REPO, APP, 'features/quant/LiveRun.tsx')), 'customer-quant-liverun');
  assert.equal(homeOf(join(REPO, APP, 'features/charts/screen/owner-values.ts')), 'customer-screens-charts-owner-values');
});
