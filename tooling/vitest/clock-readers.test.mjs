// tooling-tests: alone. It writes throwaway test files into packages/events/src and runs that package's vitest on them.
// The year-ahead run takes only the test files each package lists as able to depend on the date (clock-readers.mjs);
// these show, on a real package (packages/events, with its own vitest config), that a normal run fails a file that can
// and is not listed, so a list cannot leave one out, and that the year-ahead run takes only listed files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clockTests, LIST, listText, readers, readersOf, ROOT, SETUP, target, vitestOnly } from './clock-readers.mjs';

const EVENTS = join(ROOT, 'packages/events');
const hasVitest = existsSync(join(EVENTS, 'node_modules/vitest'));
let n = 0;

/** Runs one throwaway test file in packages/events under its own config; `ahead` as the year-ahead run does. */
function run(body, { ahead = false } = {}) {
  const name = `src/clock-probe-${process.pid}-${n++}.test.ts`;
  const path = join(EVENTS, name);
  writeFileSync(path, `import { expect, it, vi } from 'vitest';\n${body}\n`);
  const env = { ...process.env };
  for (const k of ['INTAFACED_CLOCK_AHEAD', 'INTAFACED_CLOCK_READS', 'INTAFACED_TEST_RESULTS']) delete env[k];
  if (ahead) env.INTAFACED_CLOCK_AHEAD = '1';
  try {
    const r = spawnSync('npx', ['vitest', 'run', '--config', 'vitest.config.ts', '--reporter=dot', name], {
      cwd: EVENTS,
      encoding: 'utf8',
      env,
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(path, { force: true });
  }
}

const skip = !hasVitest && 'dependencies are not installed';

test('the watch fails a file in packages/events that reads the clock and is not listed, naming the fix', { skip }, () => {
  const r = run(`it('reads now', () => { expect(Date.now()).toBeGreaterThan(0); });`);
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /can depend on the date \(it reads the clock/);
  assert.match(r.out, /node tooling\/vitest\/clock-readers\.mjs --add packages\/events src\/clock-probe-/);
});

test('it fails one whose fake timers start at the real time', { skip }, () => {
  const r = run(`it('fakes now', () => { vi.useFakeTimers(); expect(1).toBe(1); vi.useRealTimers(); });`);
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /starts fake timers at the real time/);
});

test('it fails one that connects out of the process (Postgres, the chains, any service), or starts a process', { skip }, () => {
  const out = run(`import net from 'node:net';
it('connects', async () => {
  await new Promise((done) => net.connect(9, '127.0.0.1').on('error', () => done()).on('connect', function () { this.destroy(); done(); }));
});`);
  assert.notEqual(out.code, 0, out.out);
  assert.match(out.out, /connects to 127\.0\.0\.1:9/);
  const child = run(`import { execFileSync } from 'node:child_process';
it('starts node', () => { expect(execFileSync('node', ['-e', 'process.stdout.write("1")']).toString()).toBe('1'); });`);
  assert.notEqual(child.code, 0, child.out);
  assert.match(child.out, /starts a child process \(execFileSync node/);
  const worker = run(`import { Worker } from 'node:worker_threads';
it('starts a worker', async () => { const w = new Worker('1', { eval: true }); await new Promise((d) => w.on('exit', d)); });`);
  assert.notEqual(worker.code, 0, worker.out);
  assert.match(worker.out, /starts a worker thread/);
});

test('it passes one that never reads the clock, pins the fake clock, or talks only to its own server', { skip }, () => {
  const plain = run(`it('adds', () => { expect(new Date(0).getTime() + 1).toBe(1); });`);
  assert.equal(plain.code, 0, plain.out);
  const pinned = run(
    `it('pins', () => { vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 0, 1)); expect(Date.now()).toBe(Date.UTC(2026, 0, 1)); vi.useRealTimers(); });`,
  );
  assert.equal(pinned.code, 0, pinned.out);
  const own = run(`import http from 'node:http';
it('asks its own server', async () => {
  const server = http.createServer((_q, s) => s.end('ok'));
  await new Promise((d) => server.listen(0, '127.0.0.1', d));
  const { port } = server.address();
  const body = await new Promise((d) => http.get({ host: '127.0.0.1', port, agent: false }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => d(b)); }));
  expect(body).toBe('ok');
  await new Promise((d) => server.close(d));
});`);
  assert.equal(own.code, 0, own.out);
});

test('a watched file behaves as it would unwatched: Date.now replaced and put back, promisify(execFile)', { skip }, () => {
  // A replaced Date.now calling the saved one must not recurse, and promisify(execFile) must still resolve to
  // { stdout, stderr }. Each file still fails, but only for being unlisted.
  const now = run(`it('moves now', () => {
  const saved = Date.now;
  Date.now = () => saved() + 60_000;
  try { expect(Date.now()).toBeGreaterThan(saved()); } finally { Date.now = saved; }
  expect(Date.now()).toBeLessThanOrEqual(saved());
});`);
  assert.match(now.out, /1 passed/, now.out);
  assert.match(now.out, /can depend on the date \(it reads the clock/);
  const exec = run(`import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
it('reads stdout and stderr', async () => {
  const out = await promisify(execFile)('node', ['-e', 'process.stdout.write("a"); process.stderr.write("b")']);
  expect(out).toEqual({ stdout: 'a', stderr: 'b' });
});`);
  assert.match(exec.out, /1 passed/, exec.out);
  assert.match(exec.out, /starts a child process \(execFile node/);
});

test('the year-ahead run skips a file the list does not name', { skip }, () => {
  // The same reader the first case fails, not listed: a year ahead vitest finds no file to run and passes.
  const r = run(`it('reads now', () => { throw new Error('ran a year ahead though not listed'); });`, { ahead: true });
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /ran a year ahead though not listed/);
});

test('a year ahead a package runs only its listed files, matched as written; a listed file that is gone matches nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'clock-readers-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    const config = new URL(`file://${dir}/vitest.config.ts`).href;
    const base = { testTimeout: 30_000, setupFiles: ['./own-setup.ts'] };
    assert.equal(clockTests(config, base, {}), base, 'no list: the package runs whole and unwatched');
    writeFileSync(join(dir, LIST), JSON.stringify({ files: ['src/a.test.ts', 'src/[id].test.ts', 'src/gone.test.ts'] }));
    assert.deepEqual(clockTests(config, base, { INTAFACED_CLOCK_AHEAD: '1' }), {
      ...base,
      include: ['src/a.test.ts', 'src/\\[id\\].test.ts', 'src/gone.test.ts'],
      passWithNoTests: true,
    });
    assert.deepEqual(clockTests(config, base, {}), { ...base, setupFiles: [SETUP, './own-setup.ts'] }, 'the watch goes first');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run && node --test x.test.mjs' } }));
    assert.equal(readers(dir), null, 'a package testing outside vitest keeps no list');
    assert.equal(clockTests(config, base, { INTAFACED_CLOCK_AHEAD: '1' }), base, 'and runs whole a year ahead');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a recorded run lists every file the watch saw, and every file that did not pass with a test run', () => {
  const dir = '/r/pkg';
  const report = {
    testResults: [
      { name: '/r/pkg/src/pure.test.ts', status: 'passed', assertionResults: [{ status: 'passed' }] },
      { name: '/r/pkg/src/red.test.ts', status: 'failed', assertionResults: [{ status: 'failed' }] },
      { name: '/r/pkg/src/skipped.test.ts', status: 'passed', assertionResults: [{ status: 'skipped' }] },
      { name: '/r/pkg/src/reads.test.ts', status: 'passed', assertionResults: [{ status: 'passed' }] },
    ],
  };
  assert.deepEqual(readersOf(dir, [{ file: 'src/reads.test.ts', why: 'x' }], report).sort(), [
    'src/reads.test.ts',
    'src/red.test.ts',
    'src/skipped.test.ts',
  ]);
});

test("the watch reads a connection's address from each way node calls connect", () => {
  assert.deepEqual(target([5432, '127.0.0.1']), { port: 5432, host: '127.0.0.1' });
  assert.deepEqual(target(['8545']), { port: 8545, host: undefined });
  assert.deepEqual(target(['/tmp/.s.PGSQL.5432']), { path: '/tmp/.s.PGSQL.5432' });
  assert.deepEqual(target([[{ port: 6379, host: 'redis' }, null]]), { port: 6379, host: 'redis' });
  assert.deepEqual(target([{ path: '/run/x.sock' }]), { path: '/run/x.sock' });
});

/**
 * The packages keeping a list though their test script runs tests outside vitest: clockTests ignores such a list (the
 * package runs whole a year ahead), so it only misleads. A config that does not pass through clockTests loses nothing
 * either: the package runs whole and unwatched, as before any list.
 */
function misplacedLists(root) {
  const out = [];
  for (const area of ['apps', 'packages', 'services', 'tooling']) {
    if (!existsSync(join(root, area))) continue;
    for (const name of readdirSync(join(root, area)))
      if (existsSync(join(root, area, name, LIST)) && !vitestOnly(join(root, area, name))) out.push(`${area}/${name}`);
  }
  return out.sort();
}

test('only a package that tests on vitest alone keeps a list', () => {
  assert.deepEqual(misplacedLists(ROOT), [], 'a package that tests outside vitest runs whole a year ahead: delete its list');
  const root = mkdtempSync(join(tmpdir(), 'clock-lists-'));
  try {
    const plant = (name, script) => {
      const dir = join(root, 'services', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: script } }));
      writeFileSync(join(dir, LIST), '{"files":[]}');
    };
    plant('vitest', 'vitest run');
    plant('jar-first', 'pnpm --filter @intafaced/sbe-codec run build:jar && vitest run');
    plant('node-test', 'vitest run && node --test a.test.mjs');
    plant('maven', 'node scripts/run-mvn.mjs test && vitest run');
    assert.deepEqual(misplacedLists(root), ['services/maven', 'services/node-test']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a written list is already in the form prettier keeps, short or long', async () => {
  const { format } = await import('prettier');
  const long = Array.from({ length: 12 }, (_, i) => `src/some/longer/folder/file-${i}.test.ts`);
  for (const files of [[], ['src/a.test.ts', 'src/b.test.ts'], long])
    assert.equal(listText(files), await format(listText(files), { parser: 'json', printWidth: 140 }));
});
