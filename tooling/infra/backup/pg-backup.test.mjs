// tooling-tests: first.
import './timing-probe.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync, chmodSync } from 'node:fs';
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
const PLANTED = mkdtempSync(join(tmpdir(), 'alerts-planted-'));
chmodSync(PLANTED, 0o755);
const containers = [];
const shells = new Map();
const ALONE = ['--network', 'none', '--cgroups', 'disabled'];

// Docker, or podman with everything it stores in memory. Starting a container makes Docker unmount an overlay, and the kernel
// first writes the whole disk out for that: on GitHub's machine 8 to 10 s of waiting for the node_modules just unpacked.
let engine = ['docker'];
let memory;
// What stands for an image in `run`: its name, or in podman a folder with its files.
let postgresImage = [PG_IMAGE];
let promtoolImage = ['--entrypoint', 'promtool', PROM_IMAGE];

const runAsync = (args) =>
  new Promise((resolve) => {
    const [program, ...first] = engine;
    execFile(program, [...first, ...args], { encoding: 'utf8' }, (err, stdout, stderr) =>
      resolve({ status: err ? (err.code ?? 1) : 0, stdout, stderr }),
    );
  });
const docker = async (args) => {
  const { status, stdout, stderr } = await runAsync(args);
  if (status !== 0) throw new Error(stderr || stdout || `${engine[0]} ${args[0]} ended with ${status}`);
  return stdout;
};
/** Runs a command that reads what `write` sends it. */
const dockerInput = async (args, write) => {
  const [program, ...first] = engine;
  const child = spawn(program, [...first, ...args], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const closed = new Promise((resolve) => child.once('close', resolve));
  const failed = await write(child.stdin).then(
    () => null,
    (e) => e,
  );
  child.stdin.destroy();
  const status = await closed;
  if (failed || status !== 0) throw new Error(`${program} ${args[0]} ended with ${status}: ${stderr.trim()} ${failed?.message ?? ''}`);
};

/** Gets both images ready: Docker's own if it has them, else their files in podman, else a pull. Then promtool runs. */
async function prepare() {
  const images = [PG_IMAGE, PROM_IMAGE];
  if ((await runAsync(['image', 'inspect', ...images])).status !== 0) {
    if (existsSync('/dev/shm') && spawnSync('podman', ['--version']).status === 0) {
      try {
        return await inMemory();
      } catch (e) {
        console.error(`Docker is used, because podman in memory did not work here: ${e.message}`);
        await removeAll();
        engine = ['docker'];
      }
    }
    await Promise.all(images.map((image) => docker(['pull', '-q', image])));
  }
  startPromtool();
  await docker(['volume', 'create', VOLUME]);
}

async function inMemory() {
  memory = mkdtempSync('/dev/shm/pg-backup-');
  engine = ['podman', '--root', join(memory, 'root'), '--runroot', join(memory, 'run'), '--tmpdir', join(memory, 'tmp')];
  const files = join(memory, 'files');
  for (const dir of ['', 'layers', 'postgres', 'promtool']) mkdirSync(join(files, dir));
  const volume = docker(['volume', 'create', VOLUME]);
  volume.catch(() => {});
  const [pg, prom] = await Promise.all([imageFiles(PG_IMAGE), imageFiles(PROM_IMAGE)]);
  const small = pg.layers.filter((l) => l.size < 10_000_000);
  const big = pg.layers.filter((l) => !small.includes(l));
  const tool = prom.layers.find((l) => l.step.includes(' /bin/promtool '));
  assert.ok(big.length === 1 && tool && pg.config.Entrypoint.length === 1, 'the images are built differently now');
  const fileOf = (l) => `/files/layers/${l.digest.slice(7)}`;
  const stored = Promise.all(small.map(async (l) => writeFileSync(join(memory, fileOf(l)), await pg.layer(l))));
  stored.catch(() => {});
  // Postgres's own Alpine layer is the container that unpacks the rest.
  const alpine = await pg.layer(pg.layers[0]);
  const base = `localhost/pg-backup-base:${tag}`;
  await dockerInput(['import', '-q', '-', base], (stdin) => pipeline(Readable.from([alpine]), stdin));
  const unpack = (script, image, layer) =>
    dockerInput(['run', '-i', '--rm', ...ALONE, '-v', `${files}:/files`, '--entrypoint', 'sh', base, '-ec', script], (stdin) =>
      image.layerInto(layer, stdin),
    );
  const tooled = unpack('tar -x -C /files/promtool', prom, tool).then(() => {
    promtoolImage = ['--entrypoint', '/bin/promtool', '--rootfs', `${join(files, 'promtool')}:O`];
    startPromtool();
  });
  tooled.catch(() => {});
  await stored;
  // In the image's own order, because a later layer replaces files of an earlier one.
  const steps = pg.layers.map((l) => (l === big[0] ? 'tar -x' : `tar -xzf ${fileOf(l)}`));
  await Promise.all([tooled, volume, unpack(['cd /files/postgres', ...steps].join('\n'), pg, big[0])]);
  const { Env, Entrypoint } = pg.config;
  postgresImage = [...Env.flatMap((e) => ['-e', e]), '--entrypoint', Entrypoint[0], '--rootfs', `${join(files, 'postgres')}:O`];
}

const removeAll = async () => {
  for (const shell of shells.values()) shell.kill();
  if (containers.length) await runAsync(['rm', '-f', ...(memory ? ['-t', '0'] : []), ...containers]);
  await runAsync(['volume', 'rm', '-f', VOLUME]);
  if (!memory) return;
  // Its files belong to the containers' users, whom only podman may act for unless this is root.
  if (process.getuid() === 0) rmSync(memory, { recursive: true, force: true });
  else spawnSync('podman', ['unshare', 'rm', '-rf', memory]);
  memory = undefined;
  containers.length = 0;
};

async function startPostgres(name, db) {
  containers.push(`${name}-${tag}`);
  const id = await docker([
    'run',
    '-d',
    '--rm',
    '--name',
    `${name}-${tag}`,
    ...(memory ? ALONE : ['--network', 'none']),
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
    ...postgresImage,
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
  const { status } = await inside(
    id,
    ['sh', '-c', 'for i in $(seq 3000); do pg_isready -q -h 127.0.0.1 -U intafaced && exit 0; sleep 0.02; done; exit 1'],
    {},
  );
  if (status !== 0) throw new Error(`postgres in ${id} never became ready`);
}

const quote = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
const ENV = { PGHOST: '127.0.0.1', PGUSER: 'intafaced', PGPASSWORD: 'intafaced', BACKUP_DIR: '/backups' };
/**
 * Runs a command in a container, as a process of its own with `env` and `input`, one after the other. One shell for each
 * container stays open for them, because every `exec` costs 60 to 150 ms.
 */
async function inside(id, command, env = ENV, input = '') {
  if (!shells.has(id)) {
    const [program, ...first] = engine;
    shells.set(id, spawn(program, [...first, 'exec', '-i', id, 'sh'], { stdio: ['pipe', 'pipe', 'inherit'] }));
  }
  const shell = shells.get(id);
  const end = randomBytes(8).toString('hex');
  const vars = Object.entries(env).map(([k, v]) => quote(`${k}=${v}`));
  const answer = new Promise((resolve, reject) => {
    let out = '';
    const read = (d) => {
      out += d;
      if (!out.endsWith(`${end}\n`)) return;
      stop();
      const [stdout, stderr, status] = out.split(end);
      resolve({ status: Number(status), stdout, stderr });
    };
    const gone = () => {
      stop();
      reject(new Error(`the shell in ${id} ended: ${out}`));
    };
    const stop = () => {
      shell.stdout.off('data', read);
      shell.off('close', gone);
    };
    shell.stdout.on('data', read);
    shell.on('close', gone);
  });
  shell.stdin.write(
    `printf %s ${quote(input)} | env ${vars.join(' ')} ${command.map(quote).join(' ')} >/tmp/out 2>/tmp/err\n` +
      `status=$?; cat /tmp/out; printf ${end}; cat /tmp/err; printf ${end}; printf '%s${end}\\n' $status\n`,
  );
  return answer;
}
const output = async (id, command, input) => {
  const { status, stdout, stderr } = await inside(id, command, ENV, input);
  if (status !== 0) throw new Error(`${command.join(' ')} ended with ${status}: ${stderr}`);
  return stdout;
};
const script = (id, args, env = {}) => inside(id, ['sh', '/backup-bin/pg-backup.sh', ...args], { ...ENV, ...env });
const psql = async (id, db, sql) => (await output(id, ['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', db, '-c', sql])).trim();
const backups = async (id) => (await output(id, ['sh', '-c', 'ls -1 /backups'])).split('\n').filter(Boolean).sort();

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
const snapshot = async (id) => {
  const input = Object.values(SNAPSHOT)
    .map(([db, sql]) => `\\connect ${db}\n${sql};\n`)
    .join('');
  const answers = (await output(id, ['psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], input)).trimEnd().split('\n');
  const keys = Object.keys(SNAPSHOT);
  assert.equal(answers.length, keys.length, `one answer each: ${answers}`);
  return Object.fromEntries(keys.map((key, i) => [key, answers[i]]));
};

let source;
let fresh;
let promtoolRuns;

before(async () => {
  await prepare();
  [source, fresh] = await Promise.all([startPostgres('pg-backup-source', 'intafaced'), startPostgres('pg-backup-fresh', 'postgres')]);
  await psql(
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
  await psql(source, 'intafaced', 'CREATE DATABASE intafaced_test OWNER intafaced');
  await psql(source, 'intafaced_test', "CREATE TABLE marker (note text); INSERT INTO marker VALUES ('second database');");
});

after(async () => {
  await promtoolRuns?.catch(() => {});
  await removeAll();
  rmSync(PLANTED, { recursive: true, force: true });
});

test('a backup restores into a fresh server with every row, role and database', async () => {
  const made = await script(source, ['backup'], { METRICS_DIR: '/backups/metrics' });
  assert.equal(made.status, 0, made.stderr);
  const [stamp] = (await backups(source)).filter((f) => /^\d{8}T\d{6}Z$/.test(f));
  assert.ok(stamp, `no complete backup in ${await backups(source)}`);
  const metrics = await output(source, ['cat', '/backups/metrics/intafaced_backup.prom']);
  assert.match(metrics, /^intafaced_backup_last_attempt_success 1$/m);
  assert.match(metrics, /^intafaced_backup_last_success_timestamp_seconds \d+$/m);

  const want = await snapshot(source);
  assert.equal(want.ledger.split(':')[1], '2000');
  const restored = await script(fresh, ['restore', `/backups/${stamp}`]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(await snapshot(fresh), want);
  const login = await inside(
    fresh,
    ['psql', '-XAtq', '-h', '127.0.0.1', '-U', 'svc_book', '-d', 'intafaced', '-c', 'SELECT count(*) FROM svc_book.entries'],
    { PGPASSWORD: 'svc_book' },
  );
  assert.equal(login.stdout.trim(), '2000', login.stderr);
});

test('restore refuses a server that already holds the database', async () => {
  const [stamp] = (await backups(source)).filter((f) => f.endsWith('Z'));
  const r = await script(source, ['restore', `/backups/${stamp}`]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /database intafaced already exists: restore only into a fresh server/);
});

test('restore refuses a backup that fails its checksums, and an unfinished one', async () => {
  const [stamp] = (await backups(source)).filter((f) => f.endsWith('Z'));
  await output(source, ['sh', '-c', `cp -r /backups/${stamp} /backups/corrupt && printf x >> /backups/corrupt/db-intafaced.dump`]);
  const corrupt = await script(source, ['restore', '/backups/corrupt']);
  assert.notEqual(corrupt.status, 0);
  assert.match(corrupt.stderr, /fails its checksums/);
  await output(source, ['sh', '-c', `rm -rf /backups/corrupt && cp -r /backups/${stamp} /backups/${stamp}.partial`]);
  const partial = await script(source, ['restore', `/backups/${stamp}.partial`]);
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /unfinished backup/);
});

test('a backup that cannot reach the database fails, keeps no backup and records the failure', async () => {
  const before = (await backups(source)).filter((f) => f.endsWith('Z'));
  const r = await script(source, ['backup'], { METRICS_DIR: '/backups/metrics', PGPORT: '1' });
  assert.notEqual(r.status, 0);
  assert.deepEqual(
    (await backups(source)).filter((f) => f.endsWith('Z')),
    before,
  );
  const metrics = await output(source, ['cat', '/backups/metrics/intafaced_backup.prom']);
  assert.match(metrics, /^intafaced_backup_last_attempt_success 0$/m);
  assert.match(metrics, /^intafaced_backup_last_success_timestamp_seconds \d+$/m);
});

test('only the newest KEEP backups are kept, and a leftover .partial is cleared', async () => {
  const [stamp] = (await backups(source)).filter((f) => f.endsWith('Z'));
  await output(source, [
    'sh',
    '-c',
    `cp -r /backups/${stamp} /backups/20000101T000000Z && cp -r /backups/${stamp} /backups/20000102T000000Z`,
  ]);
  assert.ok((await backups(source)).some((f) => f.endsWith('.partial')));
  // A backup is named after its second, so the next one has to wait for another second.
  await output(source, ['sh', '-c', `while [ "$(date -u +%Y%m%dT%H%M%SZ)" = ${stamp} ]; do sleep 0.02; done`]);
  const r = await script(source, ['backup'], { KEEP: '2' });
  assert.equal(r.status, 0, r.stderr);
  const left = (await backups(source)).filter((f) => f !== 'metrics');
  assert.equal(left.length, 2, `${left}`);
  assert.ok(!left.includes('20000101T000000Z') && !left.includes('20000102T000000Z'), `${left}`);
  assert.ok(
    left.every((f) => /^\d{8}T\d{6}Z$/.test(f)),
    `${left}`,
  );
});

function startPromtool() {
  promtoolRuns = runPromtool();
  promtoolRuns.catch(() => {});
}

async function runPromtool() {
  copyFileSync(join(INFRA, ALERT_TESTS), join(PLANTED, ALERT_TESTS));
  const rules = readFileSync(join(INFRA, 'prometheus-alerts.yaml'), 'utf8');
  const planted = rules.replace(
    /(expr: up\{job!~"prometheus\|app-health"\} == 0 or probe_success\{job="app-health"\} == 0\n\s+for: )2m/,
    '$110m',
  );
  writeFileSync(join(PLANTED, 'prometheus-alerts.yaml'), planted);
  const promtool = (dir, args) =>
    runAsync(['run', '--rm', ...(memory ? ALONE : ['--network', 'none']), '-v', `${dir}:/cfg:ro`, '-w', '/cfg', ...promtoolImage, ...args]);
  const [config, tested, faulty] = await Promise.all([
    promtool(INFRA, ['check', 'config', 'prometheus.yaml']),
    promtool(INFRA, ['test', 'rules', ALERT_TESTS]),
    promtool(PLANTED, ['test', 'rules', ALERT_TESTS]),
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
