import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { text } from 'node:stream/consumers';
import { writeStackRecords } from '../scripts/local-test-facts.mjs';
import { localPgBin, readProcessIdentity } from '../scripts/local-test-state.mjs';
import { betaPaths, syncData } from './beta-host.mjs';

const REPO = path.resolve(import.meta.dirname, '..', '..');
/** A socket's path may have about 100 letters, and a Mac's own folder for such things takes half of them. */
const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'beta-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
};
const freePort = () =>
  new Promise((done) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

/** What a stop may take here. The session has five seconds for everything, on a machine that is busy ending. */
const STOP_MS = 2_800;
/** A busy machine is slow now and then, our own code every time: only a stop that is too slow this often is ours. */
const STOPS = 3;

// Catches: the session ends and takes the databases with it in the middle of what they write, as it did until now.
test('when the session ends the ledger finishes first and Postgres is shut down, within the five seconds there are', async (t) => {
  const home = folder(t);
  const paths = { ...betaPaths(home), checkout: REPO };
  fs.mkdirSync(path.dirname(paths.unit), { recursive: true });
  for (const dir of ['run', 'data']) fs.mkdirSync(path.join(paths.state, dir), { recursive: true });
  fs.writeFileSync(paths.unit, '');

  const bin = localPgBin();
  const data = path.join(paths.state, 'data', 'postgres');
  const env = { PATH: process.env.PATH, HOME: home, LC_ALL: 'C' };
  const pg = (tool, ...args) => {
    const r = spawnSync(path.join(bin, tool), args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(r.status, 0, r.stderr || r.error?.message);
    return r.stdout;
  };
  pg('initdb', '-D', data, '-U', 'somebody', '--auth=trust', '--no-sync');

  // Exactly what systemd will run, from the file it reads.
  assert.equal(
    syncData(paths, () => ({ status: 0 })),
    'set',
  );
  const unit = fs.readFileSync(paths.dataUnit, 'utf8');
  const line = (name) => new RegExp(`^${name}=(.*)$`, 'm').exec(unit)[1];
  const [node, ...args] = line('ExecStop').split(' ');

  const port = await freePort();
  const log = path.join(home, 'postgres.log');
  const postmaster = path.join(data, 'postmaster.pid');
  t.after(() => fs.existsSync(postmaster) && spawnSync(path.join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', 'stop'], { env }));

  // What the ledger does: it hears the word, finishes, and only then goes. It writes down whether its database was still there.
  const note = path.join(home, 'ledger-ended');
  const program = path.join(home, 'ledger.mjs');
  fs.writeFileSync(
    program,
    `import fs from 'node:fs';
const [, , note, postmaster] = process.argv;
process.on('SIGTERM', () => setTimeout(() => {
  fs.writeFileSync(note, String(fs.existsSync(postmaster)));
  process.exit(0);
}, 300));
console.log('up');
setInterval(() => undefined, 1000);
`,
  );

  /** Everything up and at work, then the stop. What it must do holds every time; only how long it took is given back. */
  const stop = async () => {
    fs.rmSync(note, { force: true });
    // Without fsync: a stop writes out 50 MB, and how long the disk of a shared machine takes for that says nothing about our stop.
    const started = spawnSync(
      path.join(bin, 'pg_ctl'),
      ['-D', data, '-l', log, '-o', `-p ${port} -h 127.0.0.1 -k ${home} -c fsync=off`, '-w', 'start'],
      {
        env,
        stdio: 'ignore',
      },
    );
    assert.equal(started.status, 0, 'Postgres started');

    // Somebody writes a lot and then sits in an open transaction for ever, as a service does that nobody tells anything.
    const sql = (...args) => ['-X', '-h', '127.0.0.1', '-p', String(port), '-U', 'somebody', '-d', 'postgres', ...args];
    pg('psql', ...sql('-c', 'DROP TABLE IF EXISTS lines'));
    pg('psql', ...sql('-c', "CREATE TABLE lines AS SELECT n, repeat('x', 500) AS body FROM generate_series(1, 100000) n"));
    const open = spawn(path.join(bin, 'psql'), sql('-c', "BEGIN; INSERT INTO lines VALUES (0, 'never agreed to'); SELECT pg_sleep(600)"), {
      env,
      stdio: 'ignore',
    });
    t.after(() => open.kill('SIGKILL'));

    const argv = [process.execPath, program, note, postmaster];
    const ledger = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'pipe', 'ignore'] });
    t.after(() => ledger.kill('SIGKILL'));
    await once(ledger.stdout, 'data');
    writeStackRecords(paths.state, { ledger: { ...readProcessIdentity(ledger.pid), pid: ledger.pid, argv } });

    const began = performance.now();
    // Never spawnSync: this process is the ledger's parent, and while it stands still the ledger that ended stays in the list of processes,
    // so the stop would wait for it as long as it ever does.
    const parked = spawn(node, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        LOCAL_STACK_PG_BIN: bin,
        ...Object.fromEntries(
          line('Environment')
            .split(' ')
            .map((one) => one.split('=')),
        ),
      },
    });
    const [[status], out, err] = await Promise.all([once(parked, 'close'), text(parked.stdout), text(parked.stderr)]);
    const took = performance.now() - began;
    assert.equal(status, 0, out + err);
    assert.equal(fs.readFileSync(note, 'utf8'), 'true', 'the ledger still had its database when it finished');
    assert.match(pg('pg_controldata', '-D', data), /^Database cluster state:\s+shut down$/m);
    return Math.round(took);
  };

  const took = [];
  while (took.length < STOPS && !took.some((ms) => ms < STOP_MS)) took.push(await stop());
  t.diagnostic(`stopped in ${took.join(', ')} ms`);
  assert.ok(Math.min(...took) < STOP_MS, `${took.join(', ')} ms, and the session has five seconds for everything`);

  const again = spawnSync(node, args, { encoding: 'utf8', env: { ...env, LOCAL_STACK_STATE: paths.state } });
  assert.equal(again.status, 0, 'where nothing runs there is nothing to stop');
});

// Catches: an update of the beta, or of this very file, that stops the databases.
test('an update never stops the databases: the stop is told to systemd once, and never by a restart', (t) => {
  const paths = { ...betaPaths(folder(t)), checkout: REPO };
  const told = [];
  let status = 1;
  const systemctl = (...args) => (told.push(args.join(' ')), { status });
  assert.equal(syncData(paths, systemctl), 'none', 'where the beta is no service');
  fs.mkdirSync(path.dirname(paths.unit), { recursive: true });
  fs.mkdirSync(paths.root, { recursive: true });
  fs.writeFileSync(paths.unit, '');
  assert.equal(syncData(paths, systemctl), 'failed');
  assert.equal(fs.existsSync(paths.dataUnit), false, 'so the next round tries again');
  status = 0;
  told.length = 0;
  assert.equal(syncData(paths, systemctl), 'set');
  assert.equal(syncData(paths, systemctl), 'keep');
  fs.appendFileSync(paths.dataUnit, '# of an older version\n');
  assert.equal(syncData(paths, systemctl), 'set');
  const steps = ['daemon-reload', 'enable intafaced-beta-data.service', 'start intafaced-beta-data.service'];
  assert.deepEqual(told, [...steps, ...steps]);
  const unit = fs.readFileSync(paths.dataUnit, 'utf8');
  assert.match(unit, /^Before=intafaced-beta\.service$/m, "the beta's own service is gone before, so nothing starts them again");
  assert.match(unit, /^RefuseManualStop=yes$/m);
});
