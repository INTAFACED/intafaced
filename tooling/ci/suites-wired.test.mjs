import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { check, judge, runLines } from './suites-wired.mjs';

test('a run line gives its config and file filters, never an option value or a shell variable', () => {
  assert.deepEqual(runLines('run: pnpm exec playwright test --config a/b.playwright.config.mjs buy/buy.pw.mjs --trace off'), [
    { config: 'a/b.playwright.config.mjs', filters: ['buy/buy.pw.mjs'] },
  ]);
  assert.deepEqual(runLines('run: pnpm exec playwright test --config=c.mjs "$FILES"'), [{ config: 'c.mjs', filters: [] }]);
  assert.deepEqual(runLines('run: pnpm exec playwright test --config "$CONFIG"'), []);
});

test('a suite no workflow runs fails unless the baseline keeps it; a baseline line for a wired suite fails', () => {
  const all = ['a.pw.mjs', 'b.pw.mjs'];
  assert.deepEqual(judge({ all, wired: new Set(['a.pw.mjs']), baseline: ['b.pw.mjs'], broken: [] }).problems, []);
  assert.match(
    judge({ all, wired: new Set(['a.pw.mjs']), baseline: [], broken: [] }).problems[0],
    /^b\.pw\.mjs runs in no workflow: run it in a workflow step/,
  );
  assert.match(
    judge({ all, wired: new Set(all), baseline: ['b.pw.mjs'], broken: [] }).problems[0],
    /lists b\.pw\.mjs, which a workflow runs now/,
  );
});

test('#4698 replayed: a new harness suite whose config no workflow runs is named (intafaced#12178, #11952, #6467)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'suites-wired-'));
  const put = (f, text) => {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), text);
  };
  put('.github/workflows/browser.yml', 'run: pnpm exec playwright test --config money/money.playwright.config.mjs\n');
  put('money/money.playwright.config.mjs', "export default { testDir: '.', testMatch: 'money.pw.mjs' };\n");
  put('money/money.pw.mjs', '');
  put('account/account.playwright.config.mjs', "export default { testDir: '.', testMatch: 'account.pw.mjs' };\n");
  put('account/account.pw.mjs', '');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  const { problems, unwired } = await check(root);
  assert.deepEqual(unwired, ['account/account.pw.mjs']);
  assert.match(problems.join('\n'), /account\/account\.pw\.mjs runs in no workflow/);
});
