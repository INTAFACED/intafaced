import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const RUNBOOK = new URL('../../docs/runbooks/beta-link.md', import.meta.url);

test('the beta runbook names Volt only as the values that stand until the new palette lands', () => {
  const stale = readFileSync(RUNBOOK, 'utf8')
    .split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => /\bVolt\b/.test(line) && !/until the new palette lands/.test(line));
  assert.deepEqual(stale, [], 'a line calls the beta Volt without saying its values stand only until the new palette lands');
});
