// CI runs the tests a year ahead too (clock-ahead.sh): a test that passes only until a literal date fails on the pull
// request that adds it, not on main on that date (main went red on 1 Dec 2026 with no commit to blame).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./clock-ahead.sh', import.meta.url));
const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const job = (id) => ci.split(`\n  ${id}:\n`)[1]?.split(/\n  [a-z-]+:\n/)[0] ?? '';

test('the unit tests run a year ahead on the same shards as the Tests job, and the seal waits for them', () => {
  const ahead = job('ahead');
  assert.match(ahead, /name: Tests a year ahead \(\$\{\{ matrix\.shard \}\}\)/);
  assert.match(ahead, /shard: \$\{\{ fromJSON\(needs\.changes\.outputs\.shards\) \}\}/);
  assert.match(ahead, /bash tooling\/ci\/clock-ahead\.sh pnpm test /);
  assert.match(ahead, /node tooling\/ci\/clock-ahead-verdict\.mjs --record /, 'the verdict, not the run, decides');
  assert.match(ahead, /a year ahead passed the planted test dated a week ahead/, 'the first shard proves the check fails');
  assert.match(
    ahead,
    /clock-ahead\.sh pnpm test --filter=@intafaced\/events --only -- src\/planted-clock-ahead\.test\.ts/,
    'the plant goes through turbo',
  );
  assert.match(job('rust-ahead'), /bash tooling\/ci\/clock-ahead\.sh cargo test --workspace --locked --no-fail-fast/);
  for (const id of ['ahead', 'rust-ahead'])
    assert.match(job(id), /CLOCK_AHEAD_SYSTEM: '1'\n[^]*?bash tooling\/ci\/clock-ahead\.sh /, `${id} preloads the shift for every process`);
  assert.match(ahead, /evm_increaseTime","params":\[31536000\]/, 'the dev chains move a year ahead with the clock');
  assert.match(job('seal-start'), /needs: \[[^\]]*\bahead\b[^\]]*\brust-ahead\b[^\]]*\]/);
});

test('turbo lets the preload through to every task, so the vitest workers read the clock ahead too', () => {
  const turbo = JSON.parse(readFileSync(new URL('../../turbo.json', import.meta.url), 'utf8'));
  for (const name of ['LD_PRELOAD', 'FAKETIME', 'FAKETIME_DONT_FAKE_MONOTONIC', 'FAKETIME_DISABLE_SHM'])
    assert.ok(turbo.globalPassThroughEnv.includes(name), `turbo.json globalPassThroughEnv lacks ${name}`);
});

const LIB = process.env.CLOCK_AHEAD_LIB ?? '/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1';
const run = (code) =>
  spawnSync('bash', [SCRIPT, process.execPath, '-e', code], { cwd: ROOT, env: { ...process.env, CLOCK_AHEAD_LIB: LIB }, encoding: 'utf8' });

test(
  'clock-ahead.sh moves the clock a year ahead: a date a week ahead is in the past there',
  { skip: !existsSync(LIB) && 'libfaketime is not installed here' },
  () => {
    const weekAhead = Date.now() + 7 * 86_400_000;
    const seen = run('process.stdout.write(String(Date.now()))');
    assert.equal(seen.status, 0, seen.stderr);
    const now = Number(seen.stdout.trim().split('\n').at(-1));
    assert.ok(now - Date.now() > 360 * 86_400_000, `the command read ${new Date(now).toISOString()}`);
    const planted = run(`if (!(${weekAhead} > Date.now())) process.exit(3)`);
    assert.equal(planted.status, 3, 'a check that a date a week ahead is still ahead fails a year ahead');
  },
);

test('the year-ahead verdict is red on any failure it does not name, and on a run it cannot read', async () => {
  const { verdict, EXEMPT } = await import('./clock-ahead-verdict.mjs');
  const fail = (file, name, kind = 'test') => ({ package: '@intafaced/x', file, kind, name, reason: 'AssertionError: planted' });
  const record = (failures, extra = {}) => ({
    outcome: 'failure',
    problems: [],
    packages: [{ name: '@intafaced/x', explained: true, failures }],
    ...extra,
  });
  assert.equal(verdict({ outcome: 'success', problems: [], packages: [] }).ok, true);
  const planted = verdict(record([fail('packages/events/src/planted-clock-ahead.test.ts', 'a date a week ahead is still ahead')]));
  assert.equal(planted.ok, false);
  assert.match(
    planted.lines[0],
    /fails a year ahead: packages\/events\/src\/planted-clock-ahead\.test\.ts › a date a week ahead is still ahead/,
  );
  assert.equal(verdict(record([], { problems: ['turbo wrote no run summary, so the failed tasks are unknown'] })).ok, false);
  assert.equal(
    verdict({
      outcome: 'failure',
      problems: [],
      packages: [{ name: '@intafaced/x', explained: false, why: 'a vitest run ended "interrupted"', failures: [] }],
    }).ok,
    false,
  );
  for (const [id, why] of EXEMPT) {
    const at = id.indexOf(' › ');
    const named = verdict(record([fail(id.slice(0, at), id.slice(at + 3))]));
    assert.equal(named.ok, true, id);
    assert.match(why, /timeout/, `${id} is named for a Postgres timeout`);
    // A named test's file is never excused whole: another test in it still holds.
    assert.equal(verdict(record([fail(id.slice(0, at), 'another test in the same file')])).ok, false);
  }
});
