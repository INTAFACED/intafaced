/**
 * intafaced#13596: a red Customer Money browser check on main is bisected and its culprit reverted, as a red CI is.
 * Only exports main already had, so the Bug test runs this on the code before the fix and sees it fail by its asserts:
 * there the bisect refused the check's Playwright configs, and a revert could only say journeys or CI, so main's
 * money check was red 6.6 of 24 hours on 4 Dec with nothing reverting it. tooling-tests.mjs runs it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTests } from './bisect-main.mjs';

const WORKFLOW = '.github/workflows/customer-money-browser.yml';
const configs = [...readFileSync(WORKFLOW, 'utf8').matchAll(/run:\s*pnpm exec playwright test --config (\S+)/g)].map((m) => m[1]);

test('the bisect takes each Playwright config the money check runs as a failing test, and still refuses a path out', () => {
  assert.ok(configs.length >= 6, `${WORKFLOW} runs its harnesses by config (${configs.length})`);
  for (const config of configs) assert.doesNotThrow(() => parseTests(config), `${config} can be bisected`);
  assert.throws(() => parseTests('apps/customer/../../x.playwright.config.mjs'), /not a test file path/);
});
