import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MONEY_JOB } from './ci-jobs-seal.mjs';

const WORKFLOW = '.github/workflows/customer-money-browser.yml';
const yml = readFileSync(new URL(`../../${WORKFLOW}`, import.meta.url), 'utf8');
const jobText = (id) => {
  const at = yml.indexOf(`\n  ${id}:\n`);
  assert.ok(at >= 0, `${WORKFLOW} has a ${id} job`);
  const next = yml.slice(at + 1).search(/\n {2}[\w-]+:\n/);
  return next < 0 ? yml.slice(at) : yml.slice(at, at + 1 + next);
};

test('the rooms are split over parts, and each step names the one it runs in (#14094)', () => {
  const rooms = jobText('money-rooms');
  assert.match(rooms, /\n {4}runs-on: ubuntu-24\.04\n/);
  assert.match(rooms, /\n {4}timeout-minutes: 20\n/, 'the limit stays 20 minutes: speed the step, never only raise the limit');
  const parts = /\n {8}part: \[([\d, ]+)\]\n/
    .exec(rooms)?.[1]
    .split(',')
    .map((n) => Number(n.trim()));
  assert.ok(parts?.length >= 2, 'the rooms are split across at least two runners');
  assert.match(rooms, new RegExp(`\\n {4}name: Money rooms \\(\\$\\{\\{ matrix\\.part \\}\\}/${parts.length}\\)\\n`));
  assert.match(rooms, /\n {6}fail-fast: false\n/, 'one red part never cancels the other');
  const steps = rooms.split(/\n {6}- /).filter((s) => s.includes('pnpm exec playwright test'));
  const partOf = (s) => Number(/\n {8}if: \$\{\{ (?:!cancelled\(\) && )?matrix\.part == (\d+) \}\}\n/.exec(s)?.[1]);
  for (const s of steps) assert.ok(parts.includes(partOf(s)), `"${s.split('\n')[0]}" names the one part it runs in`);
  assert.deepEqual([...new Set(steps.map(partOf))].sort(), parts, 'every part runs a room');
});

test('the run has one verdict: the job the merge seal reads passes only when every part did (#14094)', () => {
  const roll = jobText('money');
  assert.match(roll, new RegExp(`\\n {4}name: ${MONEY_JOB}\\n`), 'the seal reads this job by its name');
  assert.match(roll, /\n {4}needs: \[money-rooms\]\n/);
  assert.match(roll, /\n {4}if: \$\{\{ !cancelled\(\) \}\}\n/, 'it runs when a part is red, and fails');
  assert.match(roll, /test "\$ROOMS" = success/);
  assert.match(jobText('seal-start'), /\n {4}needs: \[money-rooms, money\]\n/, 'the seal starts after the verdict');
});
