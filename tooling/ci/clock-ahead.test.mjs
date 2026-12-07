// CI runs the tests a year ahead too (clock-ahead.sh): a test that passes only until a literal date fails on the pull
// request that adds it, not on main on that date (main went red on 1 Dec 2026 with no commit to blame).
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
const job = (id) => ci.split(`\n  ${id}:\n`)[1]?.split(/\n  [a-z-]+:\n/)[0] ?? '';

test('the unit tests run a year ahead on the same shards as the Tests job, and the seal waits for them', () => {
  const ahead = job('ahead');
  assert.match(ahead, /name: Tests a year ahead \(\$\{\{ matrix\.shard \}\}\)/);
  assert.match(ahead, /shard: \$\{\{ fromJSON\(needs\.changes\.outputs\.shards\) \}\}/);
  assert.match(ahead, /bash tooling\/ci\/clock-ahead\.sh pnpm test /);
  assert.doesNotMatch(ahead, /continue-on-error/, 'no failure a year ahead is excused');
  assert.match(ahead, /a year ahead passed the planted test dated a week ahead/, 'the first shard proves the check fails');
  assert.match(
    ahead,
    /INTAFACED_CLOCK_AHEAD=1 bash tooling\/ci\/clock-ahead\.sh pnpm test --filter=@intafaced\/events --only -- src\/planted-clock-ahead\.test\.ts/,
    'the plant goes through turbo, and through the listed files only, as the run below',
  );
  assert.match(
    ahead,
    /node tooling\/vitest\/clock-readers\.mjs --add packages\/events src\/planted-clock-ahead\.test\.ts\n/,
    "the plant is listed as a clock reader, as the watch on today's run demands",
  );
  // The crates the `rust-parts` jobs test, part by part (#12185: the touched crates and their dependents, else the whole
  // workspace; rust-scope.mjs PARTS).
  assert.match(job('rust-ahead'), /bash tooling\/ci\/clock-ahead\.sh cargo test \$RUST_PART --locked --no-fail-fast/);
  for (const id of ['rust-parts', 'rust-ahead'])
    assert.match(
      job(id),
      /part=\$\(node tooling\/ci\/rust-scope\.mjs --part "\$PART" \$RUST_CRATES\)\n\s+echo "RUST_PART=\$part" >> "\$GITHUB_ENV"/,
      `${id} reads its crates`,
    );
  assert.match(job('rust-ahead'), /CLOCK_AHEAD_WITH: shift/, 'the Rust tests use the compiled shift, which a cleared environment keeps');
  for (const id of ['ahead', 'rust-ahead'])
    assert.match(job(id), /CLOCK_AHEAD_SYSTEM: '1'\n[^]*?bash tooling\/ci\/clock-ahead\.sh /, `${id} preloads the shift for every process`);
  assert.match(
    ahead,
    /INTAFACED_CLOCK_AHEAD: '1'\n[^]*?bash tooling\/ci\/clock-ahead\.sh pnpm test --continue/,
    'a package that lists its clock readers (tooling/vitest/clock-readers.mjs) runs only those a year ahead',
  );
  assert.match(ahead, /evm_increaseTime","params":\[31536000\]/, 'the dev chains move a year ahead with the clock');
  assert.match(job('seal-start'), /needs: \[[^\]]*\bahead\b[^\]]*\brust-ahead\b[^\]]*\]/);
});

test('turbo lets the preload through to every task, so the vitest workers read the clock ahead too', () => {
  const turbo = JSON.parse(readFileSync(new URL('../../turbo.json', import.meta.url), 'utf8'));
  for (const name of [
    'LD_PRELOAD',
    'FAKETIME',
    'FAKETIME_DONT_FAKE_MONOTONIC',
    'FAKETIME_DISABLE_SHM',
    'NO_FAKE_STAT',
    'FAKETIME_SKIP_CMDS',
  ])
    assert.ok(turbo.globalPassThroughEnv.includes(name), `turbo.json globalPassThroughEnv lacks ${name}`);
  assert.ok(turbo.globalPassThroughEnv.includes('INTAFACED_CLOCK_AHEAD'), 'the year-ahead switch reaches the vitest configs');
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
