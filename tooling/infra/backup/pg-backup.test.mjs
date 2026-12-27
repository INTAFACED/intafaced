// tooling-tests: first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
// TEMPORARY MEASUREMENT 3 (never merged)
const said = [];
for (const v of 'abbab') {
  const t = Date.now();
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', `${import.meta.dirname}/variant-${v}.mjs`], { encoding: 'utf8', env });
  said.push(
    `${v} ${((Date.now() - t) / 1000).toFixed(1)} s, exit ${r.status}, load ${readFileSync('/proc/loadavg', 'utf8').split(' ')[0]}`,
  );
}
test('AB ' + said.join(' | '), () => assert.fail('PROBE measured'));
