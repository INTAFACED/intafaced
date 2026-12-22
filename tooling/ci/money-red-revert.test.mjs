import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTests } from './bisect-main.mjs';

const WORKFLOW = '.github/workflows/customer-money-browser.yml';
const configs = [...readFileSync(WORKFLOW, 'utf8').matchAll(/run:\s*pnpm exec playwright test --config (\S+)/g)].map((m) => m[1]);

test('the bisect takes each Playwright config the money check runs as a failing test, and still refuses a path out', () => {
  assert.equal(configs.length, 2, `${WORKFLOW} runs its harnesses by config (${configs.length})`);
  for (const config of configs) assert.doesNotThrow(() => parseTests(config), `${config} can be bisected`);
  assert.throws(() => parseTests('apps/customer/../../x.playwright.config.mjs'), /not a test file path/);
});
