/**
 * bisect-main.mjs: the install retry, the binary search, the culprit's confirmation, the input parsing and the traced-red
 * writes against a stub GitHub. tooling-tests.mjs runs it with every other tooling test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BROWSER_CHECK,
  MAIN_RED_TITLE,
  MONEY_RED_TITLE,
  browserChecksFail,
  browserOrStop,
  parseTests,
  redIssueTitle,
  writesToMain,
} from './bisect-main.mjs';
import { MONEY_CHECK, MONEY_WORKFLOW_FILE, browserCheckSteps, checkIssueTitle } from './post-merge-trust.mjs';

// intafaced#13596: a red Customer Money browser check on main is bisected by its Playwright configs and reverted.
const MONEY_CFG = 'apps/customer/src/features/coin/screen/coin.playwright.config.mjs';

test('a money check red: its Playwright configs are taken as the failing tests, and anything else stays refused', () => {
  assert.deepEqual(parseTests(MONEY_CFG), [MONEY_CFG]);
  for (const cfg of browserCheckSteps(readFileSync(MONEY_WORKFLOW_FILE, 'utf8')).values())
    assert.ok(BROWSER_CHECK.test(cfg), `${cfg}: every config the money check runs can be bisected`);
  for (const bad of [
    'apps/customer/../../x.playwright.config.mjs',
    'apps/customer/src/a.playwright.config.mjs; rm -rf /',
    'tooling/x.playwright.config.mjs',
  ])
    assert.throws(() => parseTests(bad), /not a test file path/, `${bad} is refused`);
  assert.equal(redIssueTitle([MONEY_CFG]), MONEY_RED_TITLE, 'told on the money check issue');
  assert.equal(redIssueTitle(['services/svc-x/src/a.test.ts']), MAIN_RED_TITLE, 'a CI red stays on "Main is red"');
  assert.equal(MONEY_RED_TITLE, checkIssueTitle(MONEY_CHECK), 'the issue post-merge-trust opens is the one the bisect finds');
});

test('a money check probe: built, the browser readied, the config run; it fails only when the config fails twice', () => {
  const runner = (fails = {}) => {
    const calls = [];
    const run = (cmd, args) => {
      const line = [cmd, ...args].join(' ');
      calls.push(line);
      const key = Object.keys(fails).find((k) => line.includes(k));
      if (key && fails[key] > 0) {
        fails[key] -= 1;
        return { status: 1 };
      }
      return { status: 0 };
    };
    return { run, calls };
  };
  const exists = () => true;
  let r = runner();
  assert.equal(browserChecksFail([MONEY_CFG], { run: r.run, exists }), false, 'a passing config: the commit passes');
  assert.deepEqual(
    r.calls.map((c) => c.split(' ').slice(0, 4).join(' ')),
    ['pnpm install --frozen-lockfile', 'pnpm exec turbo run', 'timeout --kill-after=30 240 pnpm', 'pnpm exec playwright test'],
    'install, build, browser, then the config',
  );
  assert.ok(r.calls.at(-1).endsWith(`--config ${MONEY_CFG}`), 'the failing config is run, nothing else');
  r = runner({ 'playwright test': 2 });
  assert.equal(browserChecksFail([MONEY_CFG], { run: r.run, exists }), true, 'the planted fault: failing twice blames the commit');
  r = runner({ 'playwright test': 1 });
  assert.equal(browserChecksFail([MONEY_CFG], { run: r.run, exists }), false, 'failing once then passing is not a break');
  r = runner({ 'turbo run build': 1 });
  assert.equal(browserChecksFail([MONEY_CFG], { run: r.run, exists }), true, "a build break is the commit's");
  r = runner();
  assert.equal(browserChecksFail([MONEY_CFG], { run: r.run, exists: () => false }), false, "a config the commit doesn't hold can't fail");
  assert.equal(r.calls.length, 0, 'and nothing runs');
  r = runner({ 'playwright install': 2 });
  assert.throws(() => browserOrStop(r.run), /stopping with no culprit/, 'a browser that never readies blames no commit');
  r = runner({ 'playwright install': 1 });
  browserOrStop(r.run);
  assert.equal(r.calls.length, 2, 'one browser flake is retried');
});

test("a search a person starts on a test branch writes to no pull request or main's issues", () => {
  assert.equal(writesToMain('main'), true);
  assert.equal(writesToMain(''), true, "Main trust's dispatch leaves base at its default, main");
  assert.equal(writesToMain(undefined), true);
  assert.equal(writesToMain('test/13596-money-plant-2'), false, "run 47540632496's planted culprit stays off #13482");
});
