import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { MONEY_JOB } from './ci-jobs-seal.mjs';

const DESK_CONFIG = 'apps/customer/src/features/trade/screen/perps/perps-fit.playwright.config.mjs';
const DESK_DIR = 'apps/customer/src/features/trade/screen/perps/desk-fit';
const WORKFLOW = '.github/workflows/customer-money-browser.yml';
const yml = readFileSync(new URL(`../../${WORKFLOW}`, import.meta.url), 'utf8');
const jobText = (id) => {
  const at = yml.indexOf(`\n  ${id}:\n`);
  assert.ok(at >= 0, `${WORKFLOW} has a ${id} job`);
  const next = yml.slice(at + 1).search(/\n {2}[\w-]+:\n/);
  return next < 0 ? yml.slice(at) : yml.slice(at, at + 1 + next);
};
const DESK_STEP = /--config apps\/customer\/src\/features\/trade\/screen\/perps\/perps-fit\.playwright\.config\.mjs/;

test('the perp desk frame checks run three at a time, and one shard each when PERPS_FIT_SHARD names it (#13967, #14094)', async () => {
  const load = async (shard) => {
    if (shard === undefined) delete process.env.PERPS_FIT_SHARD;
    else process.env.PERPS_FIT_SHARD = shard;
    return (await import(`${new URL(`../../${DESK_CONFIG}`, import.meta.url).href}?shard=${shard}`)).default;
  };
  const all = await load(undefined);
  assert.ok(Number.isInteger(all.workers) && all.workers >= 3, `${DESK_CONFIG} runs ${all.workers} worker(s)`);
  assert.notEqual(all.fullyParallel, true, 'the tests of one file stay in order, in one worker');
  assert.equal(all.shard ?? null, null, 'unset, every desk check runs (a laptop, the bisect)');
  assert.deepEqual((await load('2/3')).shard, { current: 2, total: 3 });
  delete process.env.PERPS_FIT_SHARD;
});

test("the desk checks have their own sharded job, so their growth never spends the Money rooms' 20 minutes (#14094)", () => {
  const rooms = jobText('money-rooms');
  assert.match(rooms, /\n {4}runs-on: ubuntu-24\.04\n/);
  assert.match(rooms, /\n {4}timeout-minutes: 20\n/, 'the limit stays 20 minutes: speed the step, never only raise the limit');
  assert.doesNotMatch(rooms, DESK_STEP, 'the rooms job runs no desk check');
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

  const desk = jobText('desk');
  assert.match(desk, /\n {4}runs-on: ubuntu-24\.04\n/, 'three workers are sized for the four-core ubuntu-24.04 runner');
  assert.match(desk, /\n {4}timeout-minutes: 20\n/, 'each desk part has its own limit');
  assert.match(desk, /\n {6}fail-fast: false\n/, 'one red part never cancels the others');
  const shards = /\n {8}shard: \[([\d, ]+)\]\n/
    .exec(desk)?.[1]
    .split(',')
    .map((n) => Number(n.trim()));
  assert.ok(shards?.length >= 2, 'the desk checks are split across at least two runners');
  assert.deepEqual(
    shards,
    shards.map((_, i) => i + 1),
    'the parts are numbered 1..n',
  );
  assert.match(desk, new RegExp(`\\n {4}name: Perp desk frame \\(\\$\\{\\{ matrix\\.shard \\}\\}/${shards.length}\\)\\n`));
  assert.match(desk, new RegExp(`PERPS_FIT_SHARD: \\$\\{\\{ matrix\\.shard \\}\\}/${shards.length}\\n`), 'each part runs its own shard');
  assert.match(desk, DESK_STEP);

  const lines = readdirSync(new URL(`../../${DESK_DIR}`, import.meta.url))
    .filter((f) => f.endsWith('.pw.mjs'))
    .reduce((n, f) => n + (readFileSync(new URL(`../../${DESK_DIR}/${f}`, import.meta.url), 'utf8').match(/^\s*test\(/gm) ?? []).length, 0);
  const tests = Math.ceil(lines * 1.4);
  const minutes = (tests * 3.5) / (3 * shards.length) / 60;
  assert.ok(
    minutes <= 10,
    `about ${tests} desk tests take about ${minutes.toFixed(1)} min a part over ${shards.length} parts: add a shard`,
  );
});

test('the run has one verdict: the job the merge seal reads passes only when the rooms and every desk part did (#14094)', () => {
  const roll = jobText('money');
  assert.match(roll, new RegExp(`\\n {4}name: ${MONEY_JOB}\\n`), 'the seal reads this job by its name');
  assert.match(roll, /\n {4}needs: \[money-rooms, desk\]\n/);
  assert.ok(
    roll.includes("\n    if: ${{ !cancelled() && (github.event_name != 'pull_request' || vars.PR_JOURNEYS == 'all') }}\n"),
    'it runs when a part is red, and fails',
  );
  assert.match(roll, /test "\$ROOMS" = success && test "\$DESK" = success/);
  assert.match(jobText('seal-start'), /\n {4}needs: \[money-rooms, desk, money\]\n/, 'the seal starts after the verdict');
});

// Catches: a version of main the mocked browser checks never ran on, which the beta would then wait on for ever, or take unread.
test('every push to main runs every part on its own commit; a pull request runs them only while PR_JOURNEYS is all', () => {
  assert.match(yml, /\n {2}push:\n {4}branches: \[main\]\n\nconcurrency:/, 'a push to main has no path filter');
  assert.match(yml, /\n {2}group: customer-money-browser-\$\{\{ github\.ref == 'refs\/heads\/main' && github\.sha \|\| github\.ref \}\}\n/);
  for (const id of ['money-rooms', 'desk'])
    assert.ok(jobText(id).includes("\n    if: ${{ github.event_name != 'pull_request' || vars.PR_JOURNEYS == 'all' }}\n"), id);
});
