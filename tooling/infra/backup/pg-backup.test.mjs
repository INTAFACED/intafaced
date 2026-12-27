// tooling-tests: first.
import './timing-probe.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { imageFiles } from './image-files.mjs';

const INFRA = join(import.meta.dirname, '..');
const COMPOSE = readFileSync(join(INFRA, '..', '..', 'docker-compose.yml'), 'utf8');
const imageOf = (service) => {
  const m = new RegExp(`^  ${service}:\\n(?:    .*\\n)*?    image: (\\S+)`, 'm').exec(COMPOSE);
  assert.ok(m, `docker-compose.yml has no image for ${service}`);
  return m[1];
};
const PG_IMAGE = imageOf('pg-backup');
const PROM_IMAGE = imageOf('prometheus');
const tag = randomBytes(4).toString('hex');
const VOLUME = `pg-backup-test-${tag}`;
const ALERT_TESTS = 'prometheus-alerts.test.yaml';
const containers = [];

const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const dockerAsync = (args) =>
  new Promise((resolve, reject) => {
    execFile('docker', args, { encoding: 'utf8' }, (err, stdout, stderr) =>
      err ? reject(new Error(stderr || stdout || err.message)) : resolve(stdout),
    );
  });
const run = (args) => spawnSync('docker', args, { encoding: 'utf8' });
const runAsync = (args) =>
  new Promise((resolve) => {
    execFile('docker', args, { encoding: 'utf8' }, (err, stdout, stderr) => resolve({ status: err ? (err.code ?? 1) : 0, stdout, stderr }));
  });
const dockerInput = async (args, write) => {
  const child = spawn('docker', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const closed = new Promise((resolve) => child.once('close', resolve));
  const written = await write(child.stdin).catch((e) => e);
  child.stdin.destroy();
  const status = await closed;
  if (written || status !== 0) throw new Error(`docker ${args[0]} ended with ${status}: ${stderr.trim()} ${written?.message ?? ''}`);
};

const HELPER = `pg-backup-helper-${tag}`;
const BASE = `pg-backup-base:${tag}`;
const UNPACKED = `pg-backup-unpacked-${tag}`;
const MOUNT = mkdtempSync(join(tmpdir(), 'pg-backup-test-'));
chmodSync(MOUNT, 0o755);
const MOUNTS = ['-v', `${INFRA}:/cfg:ro`, '-v', `${MOUNT}:/mnt:ro`];
const memoryVolume = (name) => dockerAsync(['volume', 'create', '--opt', 'type=tmpfs', '--opt', 'device=tmpfs', name]);
const startHelper = (image, args = []) => {
  containers.push(HELPER);
  return dockerAsync(['run', '-d', '--rm', '--name', HELPER, '--user', 'root', '--entrypoint', 'sleep', ...MOUNTS, ...args, image, '600']);
};

/**
 * The `docker run` arguments for Postgres, and promtool's runs in the helper container, which start as soon as it is there.
 * From this machine's images, else from the images' own files, else from a pull.
 */
async function programs() {
  const all = [PG_IMAGE, PROM_IMAGE];
  const asImages = async () => {
    await startHelper(PROM_IMAGE);
    return { postgres: [PG_IMAGE], runs: runPromtool('/bin/promtool') };
  };
  if ((await runAsync(['image', 'inspect', ...all])).status === 0) return asImages();
  try {
    return await fromFiles();
  } catch (e) {
    console.error(`the images are pulled, because their files could not be used: ${e.message}`);
    run(['rm', '-f', HELPER]);
    await Promise.all(all.map((image) => dockerAsync(['pull', '-q', image])));
    return asImages();
  }
}

/** One small image (Postgres's own Alpine) is stored; the rest is unpacked by a container of it, into memory. */
async function fromFiles() {
  const [pg, prom] = await Promise.all([imageFiles(PG_IMAGE), imageFiles(PROM_IMAGE), memoryVolume(UNPACKED)]);
  const small = pg.layers.filter((l) => l.size < 10_000_000);
  const big = pg.layers.filter((l) => !small.includes(l));
  const tool = prom.layers.find((l) => l.step.includes(' /bin/promtool '));
  assert.ok(big.length === 1 && tool, 'the images are built differently now');
  const stored = Promise.all(small.map(async (l) => writeFileSync(join(MOUNT, l.digest.slice(7)), await pg.layer(l))));
  stored.catch(() => {});
  const alpine = await pg.layer(pg.layers[0]);
  await dockerInput(['import', '-', BASE], (stdin) => pipeline(Readable.from([alpine]), stdin));
  await startHelper(BASE, ['-v', `${UNPACKED}:/files`]);
  const unpack = (script, image, layer) =>
    dockerInput(['exec', '-i', HELPER, 'sh', '-ec', script], (stdin) => image.layerInto(layer, stdin));

  const postgres = async () => {
    await stored;
    // In the image's own order. Docker puts its three files into /etc, which is read-only for the servers.
    const steps = pg.layers.map((l) => (l === big[0] ? 'tar -x' : `tar -xzf /mnt/${l.digest.slice(7)}`));
    await unpack(
      ['mkdir /files/postgres', 'cd /files/postgres', ...steps, 'touch etc/hosts etc/hostname etc/resolv.conf'].join('\n'),
      pg,
      big[0],
    );
    const { Env, Entrypoint } = pg.config;
    assert.equal(Entrypoint.length, 1);
    const folders = ['bin', 'docker-entrypoint-initdb.d', 'etc', 'lib', 'sbin', 'usr'].flatMap((f) => [
      '--mount',
      `type=volume,src=${UNPACKED},dst=/${f},volume-subpath=postgres/${f},readonly`,
    ]);
    return [...folders, ...Env.flatMap((e) => ['-e', e]), '--entrypoint', Entrypoint[0], BASE];
  };
  const promtool = async () => {
    await unpack('mkdir /files/promtool\ncd /files/promtool\ntar -x', prom, tool);
    return '/files/promtool/bin/promtool';
  };
  const program = promtool();
  const runs = program.then(runPromtool);
  runs.catch(() => {});
  const [args] = await Promise.all([postgres(), program]);
  return { postgres: args, runs };
}

// The data folder lives in memory and initdb does not sync it: these servers never outlive the test.
async function startPostgres(name, db, image) {
  containers.push(`${name}-${tag}`);
  const id = await dockerAsync([
    'run',
    '-d',
    '--rm',
    '--name',
    `${name}-${tag}`,
    '--tmpfs',
    '/var/lib/postgresql/data',
    '-e',
    'POSTGRES_INITDB_ARGS=--no-sync',
    '-e',
    'POSTGRES_USER=intafaced',
    '-e',
    'POSTGRES_PASSWORD=intafaced',
    '-e',
    `POSTGRES_DB=${db}`,
    '-v',
    `${VOLUME}:/backups`,
    '-v',
    `${import.meta.dirname}:/backup-bin:ro`,
    ...image,
    '-c',
    'fsync=off',
    '-c',
    'synchronous_commit=off',
    '-c',
    'full_page_writes=off',
  ]);
  await ready(id.trim());
  return id.trim();
}

async function ready(id) {
  await dockerAsync([
    'exec',
    id,
    'sh',
    '-c',
    'for i in $(seq 600); do pg_isready -q -h 127.0.0.1 -U intafaced && exit 0; sleep 0.1; done; exit 1',
  ]).catch(() => {
    throw new Error(`postgres in ${id} never became ready`);
  });
}

const ENV = ['-e', 'PGHOST=127.0.0.1', '-e', 'PGUSER=intafaced', '-e', 'PGPASSWORD=intafaced', '-e', 'BACKUP_DIR=/backups'];
const script = (id, args, env = []) => run(['exec', ...ENV, ...env, id, 'sh', '/backup-bin/pg-backup.sh', ...args]);
const psql = (id, db, sql) => docker(['exec', ...ENV, id, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql]).trim();
const backups = (id) => docker(['exec', id, 'sh', '-c', 'ls -1 /backups']).split('\n').filter(Boolean).sort();

const SNAPSHOT = {
  ledger: ['intafaced', "SELECT md5(string_agg(t::text, ',' ORDER BY id)) || ':' || count(*) FROM svc_book.entries t"],
  sum: ['intafaced', 'SELECT sum(amount)::text FROM svc_book.entries'],
  owner: ['intafaced', "SELECT schema_owner FROM information_schema.schemata WHERE schema_name = 'svc_book'"],
  seq: ['intafaced', 'SELECT last_value FROM svc_book.entries_id_seq'],
  test: ['intafaced_test', 'SELECT note FROM marker'],
  login: ['postgres', "SELECT rolcanlogin FROM pg_roles WHERE rolname = 'svc_book'"],
  dbs: ['postgres', "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database WHERE NOT datistemplate"],
};
/** Every answer of SNAPSHOT in one psql, which connects to each database in turn. */
const snapshot = (id) => {
  const input = Object.values(SNAPSHOT)
    .map(([db, sql]) => `\\connect ${db}\n${sql};\n`)
    .join('');
  const args = ['exec', '-i', ...ENV, id, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'];
  const answers = docker(args, { input, stdio: ['pipe', 'pipe', 'pipe'] })
    .trimEnd()
    .split('\n');
  const keys = Object.keys(SNAPSHOT);
  assert.equal(answers.length, keys.length, `one answer each: ${answers}`);
  return Object.fromEntries(keys.map((key, i) => [key, answers[i]]));
};

let source;
let fresh;
let promtoolRuns;

before(async () => {
  const [{ postgres, runs }] = await Promise.all([programs(), memoryVolume(VOLUME)]);
  promtoolRuns = runs;
  [source, fresh] = await Promise.all([
    startPostgres('pg-backup-source', 'intafaced', postgres),
    startPostgres('pg-backup-fresh', 'postgres', postgres),
  ]);
  psql(
    source,
    'intafaced',
    `
    CREATE ROLE svc_book LOGIN PASSWORD 'svc_book';
    CREATE SCHEMA svc_book AUTHORIZATION svc_book;
    CREATE TABLE svc_book.entries (id bigserial PRIMARY KEY, account text NOT NULL, amount numeric(38,18) NOT NULL,
      meta jsonb NOT NULL, at timestamptz NOT NULL DEFAULT '2026-11-23T00:00:00Z');
    ALTER TABLE svc_book.entries OWNER TO svc_book;
    INSERT INTO svc_book.entries (account, amount, meta)
      SELECT 'acct-' || g, (g * 1.000000000000000001)::numeric(38,18), jsonb_build_object('g', g) FROM generate_series(1, 2000) g;`,
  );
  psql(source, 'intafaced', 'CREATE DATABASE intafaced_test OWNER intafaced');
  psql(source, 'intafaced_test', "CREATE TABLE marker (note text); INSERT INTO marker VALUES ('second database');");
});

after(async () => {
  await promtoolRuns?.catch(() => {});
  await runAsync(['rm', '-f', ...containers]);
  await Promise.all([runAsync(['volume', 'rm', '-f', VOLUME, UNPACKED]), runAsync(['image', 'rm', '-f', BASE])]);
  rmSync(MOUNT, { recursive: true, force: true });
});

test('a backup restores into a fresh server with every row, role and database', () => {
  const made = script(source, ['backup'], ['-e', 'METRICS_DIR=/backups/metrics']);
  assert.equal(made.status, 0, made.stderr);
  const [stamp] = backups(source).filter((f) => /^\d{8}T\d{6}Z$/.test(f));
  assert.ok(stamp, `no complete backup in ${backups(source)}`);
  const metrics = docker(['exec', source, 'cat', '/backups/metrics/intafaced_backup.prom']);
  assert.match(metrics, /^intafaced_backup_last_attempt_success 1$/m);
  assert.match(metrics, /^intafaced_backup_last_success_timestamp_seconds \d+$/m);

  const want = snapshot(source);
  assert.equal(want.ledger.split(':')[1], '2000');
  const restored = script(fresh, ['restore', `/backups/${stamp}`]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(snapshot(fresh), want);
  const login = run([
    'exec',
    '-e',
    'PGPASSWORD=svc_book',
    fresh,
    'psql',
    '-XAtq',
    '-h',
    '127.0.0.1',
    '-U',
    'svc_book',
    '-d',
    'intafaced',
    '-c',
    'SELECT count(*) FROM svc_book.entries',
  ]);
  assert.equal(login.stdout.trim(), '2000', login.stderr);
});

test('restore refuses a server that already holds the database', () => {
  const [stamp] = backups(source).filter((f) => f.endsWith('Z'));
  const r = script(source, ['restore', `/backups/${stamp}`]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /database intafaced already exists: restore only into a fresh server/);
});

test('restore refuses a backup that fails its checksums, and an unfinished one', () => {
  const [stamp] = backups(source).filter((f) => f.endsWith('Z'));
  docker(['exec', source, 'sh', '-c', `cp -r /backups/${stamp} /backups/corrupt && printf x >> /backups/corrupt/db-intafaced.dump`]);
  const corrupt = script(source, ['restore', '/backups/corrupt']);
  assert.notEqual(corrupt.status, 0);
  assert.match(corrupt.stderr, /fails its checksums/);
  docker(['exec', source, 'sh', '-c', `rm -rf /backups/corrupt && cp -r /backups/${stamp} /backups/${stamp}.partial`]);
  const partial = script(source, ['restore', `/backups/${stamp}.partial`]);
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /unfinished backup/);
});

test('a backup that cannot reach the database fails, keeps no backup and records the failure', () => {
  const before = backups(source).filter((f) => f.endsWith('Z'));
  const r = script(source, ['backup'], ['-e', 'METRICS_DIR=/backups/metrics', '-e', 'PGPORT=1']);
  assert.notEqual(r.status, 0);
  assert.deepEqual(
    backups(source).filter((f) => f.endsWith('Z')),
    before,
  );
  const metrics = docker(['exec', source, 'cat', '/backups/metrics/intafaced_backup.prom']);
  assert.match(metrics, /^intafaced_backup_last_attempt_success 0$/m);
  assert.match(metrics, /^intafaced_backup_last_success_timestamp_seconds \d+$/m);
});

test('only the newest KEEP backups are kept, and a leftover .partial is cleared', () => {
  const [stamp] = backups(source).filter((f) => f.endsWith('Z'));
  docker([
    'exec',
    source,
    'sh',
    '-c',
    `cp -r /backups/${stamp} /backups/20000101T000000Z && cp -r /backups/${stamp} /backups/20000102T000000Z`,
  ]);
  assert.ok(backups(source).some((f) => f.endsWith('.partial')));
  const r = script(source, ['backup'], ['-e', 'KEEP=2']);
  assert.equal(r.status, 0, r.stderr);
  const left = backups(source).filter((f) => f !== 'metrics');
  assert.equal(left.length, 2, `${left}`);
  assert.ok(!left.includes('20000101T000000Z') && !left.includes('20000102T000000Z'), `${left}`);
  assert.ok(
    left.every((f) => /^\d{8}T\d{6}Z$/.test(f)),
    `${left}`,
  );
});

async function runPromtool(program) {
  const dir = join(MOUNT, 'planted');
  mkdirSync(dir);
  copyFileSync(join(INFRA, ALERT_TESTS), join(dir, ALERT_TESTS));
  const rules = readFileSync(join(INFRA, 'prometheus-alerts.yaml'), 'utf8');
  const planted = rules.replace(
    /(expr: up\{job!~"prometheus\|app-health"\} == 0 or probe_success\{job="app-health"\} == 0\n\s+for: )2m/,
    '$110m',
  );
  writeFileSync(join(dir, 'prometheus-alerts.yaml'), planted);
  const promtool = (cwd, args) => runAsync(['exec', '-u', 'nobody', '-w', cwd, HELPER, program, ...args]);
  const [config, tested, faulty] = await Promise.all([
    promtool('/cfg', ['check', 'config', 'prometheus.yaml']),
    promtool('/cfg', ['test', 'rules', ALERT_TESTS]),
    promtool('/mnt/planted', ['test', 'rules', ALERT_TESTS]),
  ]);
  return { config, tested, faulty, rules, planted };
}

test('promtool loads prometheus.yaml with its alert rules, and the rules pass their unit tests', async () => {
  const { config, tested } = await promtoolRuns;
  assert.equal(config.status, 0, config.stdout + config.stderr);
  assert.match(config.stdout, /SUCCESS: 7 rules found/);
  assert.equal(tested.status, 0, tested.stdout + tested.stderr);
});

test('the rule tests fail on a planted fault: a down service waiting 10 minutes instead of 2', async () => {
  const { faulty, rules, planted } = await promtoolRuns;
  assert.notEqual(planted, rules, 'the plant did not apply');
  assert.notEqual(faulty.status, 0, 'promtool passed a planted fault');
  assert.match(faulty.stdout + faulty.stderr, /alertname: ServiceDown/);
});
