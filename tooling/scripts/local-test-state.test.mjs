// tooling-tests: alone. It takes the checkout's index.lock.
// State isolation, including the detached market child; no stack, database or real funds started.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  localStackState,
  localPgOsUser,
  localPgBin,
  assertStackOwnership,
  assertComposeOwnership,
  composeSqlRead,
  processRecordMatches,
  postgresProcessMatches,
  readKernelStart,
  readPostgresMark,
  writePostgresMark,
} from './local-test-state.mjs';
import { stackPaths as marketPaths } from './local-test-market.mjs';
import { stackPaths as worldPaths } from './local-test-world.mjs';
import { gatePaths } from './local-test-gates.mjs';

assert.equal(localStackState('/test-home', {}), '/test-home/.intafaced/local-test-stack');
assert.equal(localStackState('/root', { LOCAL_STACK_STATE: '/srv/stack' }), '/srv/stack');
assert.equal(localPgOsUser({}, 501), null);
assert.equal(localPgOsUser({}, 0), 'postgres');

// psql and pg_ctl: the setting, else Homebrew's on the Mac, else a Linux box's newest /usr/lib/postgresql major.
{
  const has = (...bins) => ({ exists: (p) => bins.some((b) => p === `${b}/pg_ctl`), list: () => ['14', '17', 'common'] });
  assert.equal(localPgBin({ LOCAL_STACK_PG_BIN: '/opt/pg/bin' }, has('/opt/homebrew/bin')), '/opt/pg/bin');
  assert.equal(localPgBin({}, has('/opt/homebrew/bin', '/usr/lib/postgresql/17/bin')), '/opt/homebrew/bin');
  // A Linux home: no /opt/homebrew, Postgres 17 from apt (main took 16, which this box does not have).
  assert.equal(localPgBin({}, has('/usr/lib/postgresql/14/bin', '/usr/lib/postgresql/17/bin')), '/usr/lib/postgresql/17/bin');
  assert.equal(localPgBin({}, { exists: () => false, list: () => [] }), '/usr/lib/postgresql/16/bin');
}
assert.equal(localPgOsUser({ LOCAL_STACK_PG_USER: 'pgrunner' }, 0), 'pgrunner');
for (const value of ['', ' ', 'relative/path']) {
  assert.throws(() => localStackState('/test-home', { LOCAL_STACK_STATE: value }), /absolute folder path/);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'local-test-state-'));
const state = path.join(home, 'fresh-test-state');
const oldState = path.join(home, '.intafaced', 'local-test-stack');
const previous = process.env.LOCAL_STACK_STATE;
const here = path.dirname(fileURLToPath(import.meta.url));
const env = { ...process.env, LOCAL_STACK_STATE: state };
const run = (script, ...args) => spawnSync(process.execPath, [path.join(here, script), ...args], { env, encoding: 'utf8' });
try {
  fs.mkdirSync(oldState, { recursive: true });
  fs.writeFileSync(path.join(oldState, 'sentinel'), 'old state must stay untouched');
  process.env.LOCAL_STACK_STATE = state;
  for (const paths of [marketPaths(home), worldPaths(home), gatePaths(home)]) {
    assert.equal(paths.stateDir, state);
    assert.equal(paths.marker, path.join(state, 'LOCAL-TEST-STACK.json'));
    assert.equal(paths.secrets, path.join(state, 'secrets.json'));
  }
  let result = run('local-test-stack.mjs', 'plan', '--json');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).stateDir, state);
  assert.equal(fs.existsSync(state), false, 'plan must remain read-only');
  // Every mutation helper must refuse the selected missing marker rather than using old state.
  for (const [script, args] of [
    ['local-test-stack.mjs', ['fund', 'test@example.invalid', 'USDT', '1']],
    ['local-test-market.mjs', ['ensure']],
    ['local-test-world.mjs', ['watch']],
    ['local-test-gates.mjs', ['apply']],
  ]) {
    result = run(script, ...args);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.includes(state), result.stderr);
  }
  fs.mkdirSync(path.join(state, 'run'), { recursive: true });
  fs.writeFileSync(
    path.join(state, 'LOCAL-TEST-STACK.json'),
    JSON.stringify({
      kind: 'intafaced-local-test-stack',
      ports: { edge: 14500, closed: 1 },
    }),
  );
  fs.writeFileSync(
    path.join(state, 'run', 'processes.json'),
    JSON.stringify({
      'market-maker': {
        pid: 999999999,
        args: ['--edge-url', 'http://127.0.0.1:1'],
      },
    }),
  );
  result = run('local-test-market.mjs', 'ensure');
  assert.equal(result.status, 0, result.stderr);
  const log = path.join(state, 'logs', 'market.log');
  const deadline = Date.now() + 5_000;
  while ((!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').includes('EXIT pid')) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(fs.existsSync(path.join(state, 'market-accounts.json')), false, 'ownership refusal must precede account creation');
  assert.match(fs.readFileSync(log, 'utf8'), /EXIT pid \d+ code 1: crashed/);
  assert.match(fs.readFileSync(log, 'utf8'), /missing ownership records/);
  assert.deepEqual(fs.readdirSync(oldState), ['sentinel']);
  assert.equal(fs.readFileSync(path.join(oldState, 'sentinel'), 'utf8'), 'old state must stay untouched');
} finally {
  if (previous === undefined) delete process.env.LOCAL_STACK_STATE;
  else process.env.LOCAL_STACK_STATE = previous;
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('local-test-state: helper isolation, read-only plan, fund refusal and detached child checks passed');

// A valid marker plus stale records must not authorize traffic to a different stack on the same ports.
const stateDir = '/fixture/fresh';
const repo = '/fixture/checkout';
const startedAt = Date.parse('2026-10-15T12:00:00Z');
const command = '/usr/bin/node /fixture/checkout/services/svc-edge/dist/index.js';
const processRecord = { pid: 20, argv: command.split(' '), startedAt: new Date(startedAt + 123).toISOString() };
const processIdentity = { command, startedAt };
assert.equal(processRecordMatches(processRecord, processIdentity), true, 'correct process matches without any other services');
assert.equal(processRecordMatches(processRecord, null), false, 'dead process');
assert.equal(
  processRecordMatches(processRecord, { ...processIdentity, startedAt: startedAt + 2124 }),
  false,
  'outside ps precision allowance',
);
assert.equal(
  processRecordMatches(processRecord, { ...processIdentity, startedAt: startedAt + 10_000 }),
  false,
  'reused PID, identical argv',
);
assert.equal(processRecordMatches(processRecord, { ...processIdentity, command: `${command} --other-root` }), false, 'extra argv');
assert.equal(
  processRecordMatches(processRecord, { ...processIdentity, command: command.replace('/checkout/', '/other-checkout/') }),
  false,
  'other checkout',
);
assert.equal(processRecordMatches({ ...processRecord, startedAt: undefined }, processIdentity), false, 'missing birth time refuses');
assert.equal(processRecordMatches({ ...processRecord, argv: undefined }, processIdentity), false, 'missing argv refuses');
assert.equal(
  postgresProcessMatches('/fixture/fresh/data/postgres', startedAt, {
    command: '/bin/postgres -D /fixture/fresh/data/postgres -p 15460',
    startedAt,
  }),
  true,
);
assert.equal(
  postgresProcessMatches('/fixture/fresh/data/postgres', startedAt, {
    command: '/bin/postgres -D /fixture/fresh/data/postgres-other -p 15460',
    startedAt,
  }),
  false,
  'Postgres data-dir prefix',
);
assert.equal(
  postgresProcessMatches('/fixture/fresh/data/postgres', startedAt, {
    command: '/bin/postgres -D /fixture/fresh/data/postgres -p 15460',
    startedAt: startedAt + 10_000,
  }),
  false,
  'Postgres PID reuse',
);
const fixture = () => ({
  stateDir,
  marker: { kind: 'intafaced-local-test-stack', repo, ports: { postgres: 15460, edge: 14500 } },
  records: { edge: { pid: 20, argv: command.split(' '), startedAt: new Date(startedAt + 123).toISOString() } },
  postgres: ['10', '/fixture/fresh/data/postgres', String(startedAt / 1000), '15460'],
  processes: new Map([
    [10, { command: '/bin/postgres -D /fixture/fresh/data/postgres -p 15460', startedAt }],
    [20, { command, startedAt }],
  ]),
  listeners: new Map([
    [10, new Set(['127.0.0.1:15460'])],
    [20, new Set(['127.0.0.1:14500'])],
  ]),
  services: ['edge'],
});
assert.doesNotThrow(() => assertStackOwnership(fixture()));
// A Node service started with this checkout's code-reach preload (service-reach.mjs) is still this checkout's.
const preloaded = (url) => {
  const f = fixture();
  const argv = command.split(' ');
  f.records.edge.argv = [argv[0], '--import', url, ...argv.slice(1)];
  f.processes.get(20).command = f.records.edge.argv.join(' ');
  return f;
};
assert.doesNotThrow(
  () => assertStackOwnership(preloaded(pathToFileURL(path.join(repo, 'tooling', 'scripts', 'service-reach.mjs')).href)),
  'ownership: the preload of this checkout passes',
);
assert.throws(
  () => assertStackOwnership(preloaded(pathToFileURL('/fixture/old/tooling/scripts/service-reach.mjs').href)),
  /edge checkout differs/,
  "ownership: another checkout's preload refuses",
);
// A Rust service (svc-ledger) is this checkout's when it runs this checkout's own binary and nothing else.
const rust = (bin) => {
  const f = fixture();
  f.marker.ports.ledger = 14501;
  f.services = ['edge', 'ledger'];
  f.records.ledger = { pid: 21, argv: bin, startedAt: new Date(startedAt + 123).toISOString() };
  f.processes.set(21, { command: bin.join(' '), startedAt });
  f.listeners.set(21, new Set(['127.0.0.1:14501']));
  return f;
};
assert.doesNotThrow(
  () => assertStackOwnership(rust(['/fixture/checkout/crates/svc-ledger/dist/svc-ledger'])),
  "ownership: this checkout's Rust binary passes",
);
for (const [bin, why] of [
  [['/fixture/old/crates/svc-ledger/dist/svc-ledger'], "another checkout's binary"],
  [['/fixture/checkout/crates/svc-ledger/dist/svc-ledger', '--other-root'], 'an extra argument'],
  [['/fixture/checkout/crates/svc-tax/dist/svc-tax'], "another service's binary"],
])
  assert.throws(() => assertStackOwnership(rust(bin)), /ledger checkout differs/, `ownership: ${why} refuses`);
for (const alter of [
  (f) => {
    f.postgres[1] = '/fixture/old/data/postgres';
  },
  (f) => {
    f.processes.delete(20);
  },
  (f) => {
    f.processes.get(20).command = '/usr/bin/node /fixture/old/services/svc-edge/dist/index.js';
  },
  (f) => {
    f.processes.get(20).startedAt += 10_000;
  },
  (f) => {
    f.listeners.set(20, new Set());
    f.listeners.set(30, new Set(['127.0.0.1:14500']));
  },
  (f) => {
    f.listeners.set(20, new Set(['*:14500']));
  },
]) {
  const example = fixture();
  alter(example);
  assert.throws(() => assertStackOwnership(example), /refusing: selected local stack is not active/);
}
console.log('local-test-state: database, process reuse, checkout and listener ownership checks passed');

// #7488: on Linux the kernel's birth mark (clock ticks since boot, /proc/<pid>/stat field 22) decides, not ps's lstart,
// which drifted past the 2-second allowance on loaded runners and made the stack refuse its own service's port.
const stat = '4242 (node (svc) x) S 1 4242 4242 0 -1 4194560 100 0 0 0 5 1 0 0 20 0 11 0 987654 1234 56 18446744073709551615';
const readStat = () => stat;
assert.equal(readKernelStart(4242, { platform: 'linux', read: readStat }), '987654', 'field 22, after a command name holding ") "');
assert.equal(readKernelStart(4242, { platform: 'darwin', read: readStat }), null, 'no birth mark off Linux');
assert.equal(
  readKernelStart(4242, {
    platform: 'linux',
    read: () => {
      throw new Error('ENOENT');
    },
  }),
  null,
  'a process that is gone has no birth mark',
);
assert.equal(readKernelStart(4242, { platform: 'linux', read: () => '4242 (node) S 1 2' }), null, 'a short stat line');
assert.equal(readKernelStart(0, { platform: 'linux', read: readStat }), null, 'no pid');
const marked = { ...processRecord, kernelStart: '987654' };
assert.equal(
  processRecordMatches(marked, { ...processIdentity, startedAt: startedAt + 5_000, kernelStart: '987654' }),
  true,
  'same kernel birth mark: ps drift no longer refuses the stack its own process (#7488)',
);
assert.equal(
  processRecordMatches(marked, { ...processIdentity, kernelStart: '987655' }),
  false,
  'a different kernel birth mark refuses, even inside the 2-second allowance (reused PID)',
);
assert.equal(
  processRecordMatches(marked, { ...processIdentity, command: `${command} x`, kernelStart: '987654' }),
  false,
  'argv still decides',
);
assert.equal(processRecordMatches(marked, processIdentity), true, 'no mark from ps (macOS): the 2-second allowance as before');
assert.equal(
  processRecordMatches(marked, { ...processIdentity, startedAt: startedAt + 2124 }),
  false,
  'no mark from ps (macOS): outside the allowance still refuses',
);
assert.equal(
  processRecordMatches(processRecord, { ...processIdentity, startedAt: startedAt + 5_000, kernelStart: '987654' }),
  false,
  'an older record without a mark keeps the allowance',
);
{
  const drifted = fixture();
  drifted.records.edge.kernelStart = '987654';
  drifted.processes.get(20).startedAt += 5_000;
  drifted.processes.get(20).kernelStart = '987654';
  assert.doesNotThrow(() => assertStackOwnership(drifted), 'ownership: same kernel birth mark passes despite ps drift');
  drifted.processes.get(20).kernelStart = '1';
  assert.throws(() => assertStackOwnership(drifted), /edge process was replaced/, 'ownership: another birth mark refuses');
}
if (process.platform === 'linux') {
  const mine = readKernelStart(process.pid);
  assert.match(mine ?? '', /^\d+$/, 'this process has a kernel birth mark');
  assert.equal(readKernelStart(process.pid), mine, 'and it does not move');
}
// #6418: on WSL ps's lstart reads 1 to 2 s off (one case 2.06 s), and Postgres was the one process still held to the
// 2-second allowance (postmaster.pid's start against lstart), so the gates refused the stack's own database. The stack
// now keeps Postgres's kernel birth mark too (run/postgres-mark.json, written when it is certainly the stack's own).
{
  const pgdata = '/fixture/fresh/data/postgres';
  const pg = { command: `/bin/postgres -D ${pgdata} -p 15460`, startedAt: startedAt + 2060, kernelStart: '555' };
  assert.equal(postgresProcessMatches(pgdata, startedAt, pg, '555'), true, 'Postgres: WSL-sized skew, same mark: passes');
  assert.equal(postgresProcessMatches(pgdata, startedAt, { ...pg, kernelStart: '556' }, '555'), false, 'Postgres: reused PID');
  assert.equal(
    postgresProcessMatches(pgdata, startedAt, { ...pg, command: `/bin/postgres -D ${pgdata}-other -p 15460` }, '555'),
    false,
    'Postgres: the -D check still decides',
  );
  assert.equal(postgresProcessMatches(pgdata, startedAt, pg), false, 'Postgres without a mark keeps the allowance');
  const skewed = fixture();
  skewed.processes.get(10).startedAt += 2060;
  skewed.processes.get(10).kernelStart = '555';
  assert.throws(() => assertStackOwnership(skewed), /postgres process/, 'no mark recorded: the allowance refuses, as before');
  skewed.postgresMark = { pid: 10, kernelStart: '555' };
  assert.doesNotThrow(() => assertStackOwnership(skewed), 'ownership: Postgres with its mark passes a WSL-sized skew');
  skewed.processes.get(10).kernelStart = '556';
  assert.throws(() => assertStackOwnership(skewed), /postgres process/, 'ownership: another Postgres birth mark refuses');
  skewed.processes.get(10).kernelStart = '555';
  skewed.postgresMark = { pid: 11, kernelStart: '555' };
  assert.throws(() => assertStackOwnership(skewed), /postgres process/, "ownership: another PID's mark is not Postgres's");
}
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-mark-'));
  try {
    assert.equal(readPostgresMark(dir), null, 'no mark file');
    writePostgresMark(dir, { pid: 10, kernelStart: '555' });
    assert.deepEqual(readPostgresMark(dir), { pid: 10, kernelStart: '555' });
    writePostgresMark(dir, null);
    assert.equal(readPostgresMark(dir), null, 'a null mark removes the file');
    fs.mkdirSync(path.join(dir, 'run'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'run', 'postgres-mark.json'), '{"pid":"10","kernelStart":555}');
    assert.equal(readPostgresMark(dir), null, 'a malformed mark is no mark');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log('local-test-state: kernel birth mark checks passed');

// A compose marker passes only when the database on its port holds its stack id and each named service answers.
{
  const marker = {
    kind: 'intafaced-local-test-stack',
    runtime: 'compose',
    stackId: 'b'.repeat(32),
    ports: { postgres: 5433, edge: 4000, identity: 4002 },
    database: { host: '127.0.0.1', port: 5433, name: 'intafaced' },
  };
  const services = ['edge', 'identity'];
  const healthy = { edge: 200, identity: 200 };
  const reads = [];
  const read =
    (stackId, health = healthy) =>
    (m, names) => {
      reads.push(names);
      return { stackId, health };
    };
  assert.deepEqual(assertComposeOwnership({ marker, services, read: read(marker.stackId) }), { marker });
  assert.deepEqual(reads.at(-1), services);
  const refused = (over, reader, why) =>
    assert.throws(() => assertComposeOwnership({ marker: { ...marker, ...over }, services, read: reader }), why);
  // Another stack on the same ports (another id, or none) never passes on stale files alone.
  refused({}, read('c'.repeat(32)), /not this compose stack/);
  refused({}, read(null), /not this compose stack/);
  refused({}, read(marker.stackId, { edge: 200, identity: 0 }), /identity does not answer/);
  // A marker that is not a compose one, has no id, or points the database off loopback is refused before anything is read.
  const before = reads.length;
  refused({ runtime: undefined }, read(marker.stackId), /not a compose marker/);
  refused({ stackId: 'short' }, read(marker.stackId), /no stack id/);
  refused({ database: { host: '10.0.0.5', port: 5433, name: 'intafaced' } }, read(marker.stackId), /loopback Postgres/);
  refused({ ports: { postgres: 5433, edge: 4000 } }, read(marker.stackId), /no identity port/);
  assert.equal(reads.length, before);
  console.log('local-test-state: compose stack id and loopback health checks passed');

  // The gates' database reads on a compose stack: the marker's loopback Postgres as a service role, compose's own password.
  const runs = [];
  const run = (db, sql) => {
    runs.push([db, sql]);
    return [['id-1', 'full']];
  };
  assert.deepEqual(composeSqlRead(marker, 'svc_identity', 'SELECT 1', { run }), [['id-1', 'full']]);
  assert.deepEqual(runs, [['postgres://svc_identity:svc_identity@127.0.0.1:5433/intafaced', 'SELECT 1']]);
  const sqlRefused = (m, role, why) => assert.throws(() => composeSqlRead(m, role, 'SELECT 1', { run }), why);
  sqlRefused({ ...marker, runtime: undefined }, 'svc_identity', /not a compose marker/);
  sqlRefused({ ...marker, database: { host: '10.0.0.5', port: 5433, name: 'intafaced' } }, 'svc_identity', /loopback Postgres/);
  sqlRefused({ ...marker, database: { host: '127.0.0.1', port: 5432, name: 'intafaced' } }, 'svc_identity', /loopback Postgres/);
  sqlRefused(marker, 'postgres', /not a service role/);
  sqlRefused(marker, "svc_identity' OR 1", /not a service role/);
  assert.equal(runs.length, 1);
  console.log('local-test-state: compose database reads stay on the marker loopback Postgres as a service role');
}
