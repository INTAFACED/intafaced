// tooling-tests: first.
import './timing-probe.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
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
const FILES = mkdtempSync(join(tmpdir(), 'pg-backup-images-'));
chmodSync(FILES, 0o755);
const images = [];
const volumes = [VOLUME];
const has = async (image) => (await runAsync(['image', 'inspect', image])).status === 0;
/** Gets an image from its own files, or by a pull when that cannot be done. */
const orPull = async (image, fromFiles) => {
  try {
    return await fromFiles(await imageFiles(image));
  } catch (e) {
    console.error(`${image}: pulled, because its files could not be used: ${e.message}`);
    await dockerAsync(['pull', '-q', image]);
    return [image];
  }
};

/** The `docker run` arguments for Postgres: the image this machine has, else one with /usr in a volume. */
async function postgresImage() {
  if (await has(PG_IMAGE)) return [PG_IMAGE];
  return orPull(PG_IMAGE, async (files) => {
    const name = `pg-backup-test-postgres:${tag}`;
    const usr = `pg-backup-usr-${tag}`;
    const unpacker = `pg-backup-unpack-${tag}`;
    images.push(name);
    volumes.push(usr);
    await files.loadSmall(name, join(FILES, 'postgres'));
    assert.equal(files.big.length, 1, 'one big layer');
    containers.push(unpacker);
    await files.unpack(files.big[0], [
      'run',
      '-i',
      '--name',
      unpacker,
      '--entrypoint',
      '/bin/busybox',
      '-v',
      `${usr}:/usr`,
      name,
      'tar',
      '-xz',
      '-C',
      '/',
    ]);
    // The big layer also changes a few small files outside /usr (bash, /etc): the commit keeps those.
    const { Entrypoint, Cmd } = JSON.parse(docker(['image', 'inspect', name]))[0].Config;
    const keep = ['--change', `ENTRYPOINT ${JSON.stringify(Entrypoint)}`, '--change', `CMD ${JSON.stringify(Cmd)}`];
    await dockerAsync(['commit', ...keep, unpacker, name]);
    return ['-v', `${usr}:/usr:ro`, name];
  });
}

/** A container that holds promtool, and the program's path in it. */
async function promtoolContainer(mounts) {
  const name = `pg-backup-promtool-${tag}`;
  const start = (image) =>
    dockerAsync(['run', '-d', '--rm', '--name', name, '--user', 'root', '--entrypoint', 'sleep', ...mounts, image, '600']);
  containers.push(name);
  const small = `pg-backup-test-promtool:${tag}`;
  let image = PROM_IMAGE;
  if (!(await has(PROM_IMAGE)))
    [image] = await orPull(PROM_IMAGE, async (files) => {
      images.push(small);
      const layer = files.big.find((l) => l.step.includes(' /bin/promtool '));
      assert.ok(layer, 'no layer with promtool');
      await files.loadSmall(small, join(FILES, 'promtool'));
      await start(small);
      await files.unpack(layer, ['exec', '-i', name, 'tar', '-xz', '-C', '/']);
      return [small];
    });
  if (image !== small) {
    run(['rm', '-f', name]); // one that its files could not fill
    await start(image);
  }
  return name;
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
  // promtool's three runs need nothing of Postgres, so they go on beside it, and their tests read the answers.
  promtoolRuns = runPromtool();
  promtoolRuns.catch(() => {});
  // In memory too: both servers hold it, so it lasts exactly as long as they do.
  const volume = dockerAsync(['volume', 'create', '--opt', 'type=tmpfs', '--opt', 'device=tmpfs', VOLUME]);
  const [image] = await Promise.all([postgresImage(), volume]);
  [source, fresh] = await Promise.all([
    startPostgres('pg-backup-source', 'intafaced', image),
    startPostgres('pg-backup-fresh', 'postgres', image),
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
  run(['rm', '-f', ...containers]);
  run(['volume', 'rm', '-f', ...volumes]);
  if (images.length) run(['image', 'rm', '-f', ...images]);
  rmSync(FILES, { recursive: true, force: true });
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

async function runPromtool() {
  const dir = join(FILES, 'planted');
  mkdirSync(dir);
  copyFileSync(join(INFRA, ALERT_TESTS), join(dir, ALERT_TESTS));
  const rules = readFileSync(join(INFRA, 'prometheus-alerts.yaml'), 'utf8');
  const planted = rules.replace(
    /(expr: up\{job!~"prometheus\|app-health"\} == 0 or probe_success\{job="app-health"\} == 0\n\s+for: )2m/,
    '$110m',
  );
  writeFileSync(join(dir, 'prometheus-alerts.yaml'), planted);
  const id = await promtoolContainer(['-v', `${INFRA}:/cfg:ro`, '-v', `${dir}:/planted:ro`]);
  const promtool = (cwd, args) => runAsync(['exec', '-u', 'nobody', '-w', cwd, id, '/bin/promtool', ...args]);
  const [config, tested, faulty] = await Promise.all([
    promtool('/cfg', ['check', 'config', 'prometheus.yaml']),
    promtool('/cfg', ['test', 'rules', ALERT_TESTS]),
    promtool('/planted', ['test', 'rules', ALERT_TESTS]),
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
