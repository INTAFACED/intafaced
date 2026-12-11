// The tests run a year ahead (clock-ahead.sh) once a day on main (year-ahead.yml, #14664): a test that passes only until
// a literal date goes red there a year before that date, not on main on the day (main went red on 1 Dec 2026 with no
// commit to blame). Until #14664 it ran on every pull request too, doubling its Tests and Rust jobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./clock-ahead.sh', import.meta.url));
const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const NIGHTLY = new URL('../../.github/workflows/year-ahead.yml', import.meta.url);
const nightly = existsSync(NIGHTLY) ? readFileSync(NIGHTLY, 'utf8') : '';
const jobIn = (text, id) => text.split(`\n  ${id}:\n`)[1]?.split(/\n  [a-z-]+:\n/)[0] ?? '';

test("a pull request's CI runs no test a year ahead, and its seal waits for none", () => {
  assert.doesNotMatch(ci, /a year ahead|clock-ahead\.sh/, 'ci.yml holds no year-ahead job');
  assert.doesNotMatch(jobIn(ci, 'seal-start'), /\bahead\b/);
});

test('the year-ahead run is daily on main and by dispatch, on every shard and Rust part, and keeps one bug issue', () => {
  assert.ok(nightly, 'year-ahead.yml runs the tests a year ahead');
  const on = nightly.split('\non:\n')[1].split('\npermissions:')[0];
  assert.match(on, /(^|\n) {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \*'\n/, 'once a day');
  assert.match(on, /\n {2}workflow_dispatch:\n/);
  const tests = jobIn(nightly, 'tests');
  assert.match(tests, /name: Tests a year ahead \(\$\{\{ matrix\.shard \}\}\)/);
  assert.match(tests, /shard: \$\{\{ fromJSON\(needs\.plan\.outputs\.shards\) \}\}/);
  assert.match(jobIn(nightly, 'plan'), /shardMatrix\(\{ full: true \}\)/, 'every shard a run-everything run takes');
  assert.match(tests, /bash tooling\/ci\/clock-ahead\.sh pnpm test --log-prefix=task --continue /);
  assert.doesNotMatch(nightly, /continue-on-error: true\n\s+run:|continue-on-error: true\n\s+env:/, 'no failure a year ahead is excused');
  assert.match(tests, /a year ahead passed the planted test dated 200 days ahead/, 'the first shard proves the check fails');
  assert.match(tests, /date -u -d '\+200 days'/);
  assert.match(
    tests,
    /clock-ahead\.sh pnpm test --log-prefix=task --filter=@intafaced\/events --only -- src\/planted-clock-ahead\.test\.ts/,
    'the plant goes through turbo',
  );
  assert.match(
    tests,
    /year-ahead-issue\.mjs --result failure --failures "\$RUNNER_TEMP\/plant" --dry-run/,
    'the plant is named by the issue script',
  );
  const rust = jobIn(nightly, 'rust');
  assert.match(rust, /bash tooling\/ci\/clock-ahead\.sh cargo test \$RUST_PART --locked --no-fail-fast/);
  assert.match(rust, /CLOCK_AHEAD_WITH: shift/, 'the Rust tests use the compiled shift, which a cleared environment keeps');
  for (const job of [tests, rust])
    assert.match(job, /CLOCK_AHEAD_SYSTEM: '1'\n[^]*?bash tooling\/ci\/clock-ahead\.sh /, 'the shift is preloaded for every process');
  assert.match(
    tests,
    /INTAFACED_CLOCK_AHEAD: '1'\n[^]*?bash tooling\/ci\/clock-ahead\.sh pnpm test --log-prefix=task --continue/,
    'a package that lists its clock readers (apps/customer/scripts/clock-readers.mjs) runs only those a year ahead',
  );
  assert.match(tests, /evm_increaseTime","params":\[31536000\]/, 'the dev chains move a year ahead with the clock');
  const issue = jobIn(nightly, 'issue');
  assert.match(issue, /needs: \[plan, tests, rust\]/);
  assert.match(issue, /github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/, 'only main keeps the issue');
  assert.match(issue, /issues: write/);
  assert.match(issue, /node tooling\/ci\/year-ahead-issue\.mjs --result "\$RESULT" --failures /);
});

test("the machine's /tmp cleaner is held before the shift goes system-wide, and started again after", () => {
  // Under the shift systemd-tmpfiles-clean reads every file in /tmp as a year old and deletes it mid-run (job 142460712138).
  const script = readFileSync(SCRIPT, 'utf8');
  assert.match(script, /^timer=systemd-tmpfiles-clean\.timer$/m);
  const hold = script.search(/^  sudo systemctl stop "\$timer"$/m);
  const preload = script.search(/^printf '%s\\n' "\$lib" \| sudo tee \/etc\/ld\.so\.preload/m);
  assert.ok(hold > 0, 'clock-ahead.sh stops systemd-tmpfiles-clean.timer');
  assert.ok(preload > hold, 'the timer is stopped before /etc/ld.so.preload is written');
  assert.match(script, /restore\(\) \{[^}]*sudo systemctl start "\$timer"/, 'restore starts the timer again');
});

const LIB = process.env.CLOCK_AHEAD_LIB ?? '/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1';
const hasCc = spawnSync('cc', ['--version']).status === 0;
const SHIFT_LIB = join(mkdtempSync(join(tmpdir(), 'clock-shift-')), 'clock-shift.so');

for (const [mode, extra, skip] of [
  ['libfaketime', { CLOCK_AHEAD_LIB: LIB }, !existsSync(LIB) && 'libfaketime is not installed here'],
  [
    'shift',
    { CLOCK_AHEAD_WITH: 'shift', CLOCK_SHIFT_LIB: SHIFT_LIB },
    // clock-shift.c is an LD_PRELOAD library for Linux (CLOCK_TAI, CLOCK_REALTIME_COARSE): CI's runners, not a Mac.
    (process.platform !== 'linux' && 'clock-shift.c builds only on Linux') || (!hasCc && 'no C compiler here'),
  ],
]) {
  const run = (code) =>
    spawnSync('bash', [SCRIPT, process.execPath, '-e', code], { cwd: ROOT, env: { ...process.env, ...extra }, encoding: 'utf8' });
  test(`clock-ahead.sh (${mode}) moves the clock a year ahead: a date a week ahead is in the past there`, { skip }, () => {
    const weekAhead = Date.now() + 7 * 86_400_000;
    const seen = run('process.stdout.write(String(Date.now()))');
    assert.equal(seen.status, 0, seen.stderr);
    const now = Number(seen.stdout.trim().split('\n').at(-1));
    assert.ok(now - Date.now() > 360 * 86_400_000, `the command read ${new Date(now).toISOString()}`);
    const planted = run(`if (!(${weekAhead} > Date.now())) process.exit(3)`);
    assert.equal(planted.status, 3, 'a check that a date a week ahead is still ahead fails a year ahead');
  });
}
