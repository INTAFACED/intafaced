// seal-app-check.mjs: only the newest seal run on a head writes the App's `CI merge seal`; it opens in progress, is
// reused within its run, and closes with the seal job's final result (failing closed on anything unknown) as the App's
// newest check; merge-seal.yml gives the App's key to the steps that need it alone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test("#13213: the App's check spends the App's budget alone, so a spent workflow budget never leaves an old verdict standing", () => {
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const steps = yml.split(/\n {6}- /).filter((s) => /node tooling\/ci\/seal-app-check\.mjs/.test(s));
  assert.equal(steps.length, 4);
  for (const s of steps) assert.doesNotMatch(s, /secrets\.GITHUB_TOKEN/);
});
