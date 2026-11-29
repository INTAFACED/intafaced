// The hand-schemas move's own pieces (the move itself is proven by its run: `node tooling/codemod/hand-schemas/run.mjs`
// prints `0 copies moved` on a checkout it has already run on).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { BROWSER_HELD, homeOf } from './run.mjs';

const REPO = resolve(new URL('../../..', import.meta.url).pathname);
const APP = 'apps/customer/src';

test('a file moves to one contracts home named from its path, features/ dropped', () => {
  assert.equal(homeOf(join(REPO, APP, 'features/pay/schemas.ts')), 'customer-pay-schemas');
  assert.equal(homeOf(join(REPO, APP, 'features/quant/LiveRun.tsx')), 'customer-quant-liverun');
  assert.equal(homeOf(join(REPO, APP, 'screens/charts/owner-values.ts')), 'customer-screens-charts-owner-values');
});

test('each schema the browser keeps lives in its file -stored sibling, which calls no service', () => {
  for (const [file, names] of Object.entries(BROWSER_HELD)) {
    const stored = join(REPO, APP, file.replace(/\.tsx?$/u, '-stored.ts'));
    assert.ok(existsSync(stored), `${stored} is missing`);
    const text = readFileSync(stored, 'utf8');
    for (const name of names) assert.match(text, new RegExp(`\\bconst ${name}\\b`, 'u'), `${name} is not declared in ${stored}`);
    // Out of garden/no-hand-schema's scope only while it calls nothing: no client, no ApiResult, no shared/api import.
    assert.doesNotMatch(text, /\.(query|mutate|rest|scopedRest|plain|call)\s*\(|\bApiClient\b|\bApiResult\b|shared\/api['"]/u, stored);
  }
});
