/**
 * #13967: the Customer Money browser checks ran past their job's 20-minute limit on main, so every run was cancelled and
 * the merge seal held every pull request. No one test had slowed: the perp desk's frame checks (desk-fit/) had grown from
 * 191 tests to 222 in a day, at about 3.5 s each, one at a time, until that step alone took 13.7 minutes of the 20.
 *
 * The desk checks share nothing between tests (each page answers its own /api calls from the demo world, the build is
 * served read-only), so they run three at a time on the job's four-core runner. The job keeps its 20-minute limit:
 * raising it would only hide the next growth.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DESK_CONFIG = 'apps/customer/src/screens/trade/perps/perps-fit.playwright.config.mjs';
const WORKFLOW = '.github/workflows/customer-money-browser.yml';

test('the perp desk frame checks run three at a time, so the Money browser checks finish inside their limit (#13967)', async () => {
  const { default: config } = await import(new URL(`../../${DESK_CONFIG}`, import.meta.url).href);
  assert.ok(
    Number.isInteger(config.workers) && config.workers >= 3,
    `${DESK_CONFIG} runs ${config.workers} worker(s): at two, the desk checks took 11 minutes and the job 18.9 of its 20 (main run 47621750556)`,
  );
  assert.notEqual(config.fullyParallel, true, 'the tests of one file stay in order, in one worker');
});

test('the Money browser checks job keeps its 20-minute limit and its four-core runner (#13967)', () => {
  const yml = readFileSync(new URL(`../../${WORKFLOW}`, import.meta.url), 'utf8');
  const job = yml.slice(yml.indexOf('  money:\n'), yml.indexOf('\n  seal-start:'));
  assert.match(job, /\n    runs-on: ubuntu-24\.04\n/, 'three workers are sized for the four-core ubuntu-24.04 runner');
  assert.match(job, /\n    timeout-minutes: 20\n/, 'the limit stays 20 minutes: speed the step, never only raise the limit');
  assert.match(job, /--config apps\/customer\/src\/screens\/trade\/perps\/perps-fit\.playwright\.config\.mjs/);
});
