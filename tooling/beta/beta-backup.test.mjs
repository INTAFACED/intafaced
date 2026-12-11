/**
 * The beta's nightly backup (#12400): the database and the state files go off the box, and the copy is read back from
 * there and restored before the night counts as backed up. The commands (pg-backup.sh, restic, the Postgres tools) are a
 * stand-in here that keeps the "off-box" copy in a folder of its own; the restore check itself, the checksums, the
 * record and the schedule are the real code. The same run against the beta's real Postgres and restic is in the PR.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BETA_BACKUP_AT, KEEP_LOCAL, backupDue, backupLimit, backupPaths, readBackupEnv, runBackup } from './beta-backup.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');

/** A beta home with its state files and stack record, and a stand-in for every command the backup runs. */
function world({ liveTables = 42, restoredTables = liveTables, corrupt = null, dumpFails = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-backup-'));
  const root = path.join(dir, 'beta');
  const state = path.join(root, 'state');
  const remote = path.join(dir, 'remote');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(root, 'invited.json'), JSON.stringify({ tokens: { 'a-b-c': { at: 1 } } }));
  fs.writeFileSync(path.join(root, 'granted.json'), JSON.stringify({ accounts: { u1: 'a-b-c' } }));
  fs.writeFileSync(path.join(root, 'testnet-funded.json'), JSON.stringify({ funder: '0xf', sends: {} }));
  fs.writeFileSync(path.join(state, 'secrets.json'), JSON.stringify({ pgAdmin: 'pw' }));
  fs.writeFileSync(path.join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ database: { port: 18460 } }));
  const calls = [];
  const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
  const exec = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    if (cmd === 'sh') {
      if (dumpFails) return { status: 1, stdout: '', stderr: 'pg_dump: connection refused' };
      const out = path.join(opts.env.BACKUP_DIR, '20261202T191700Z');
      fs.mkdirSync(out, { recursive: true });
      const parts = {
        'globals.sql': 'CREATE ROLE x;',
        'databases.txt': 'intafaced_local_test\n',
        'db-intafaced_local_test.dump': 'PGDMP rows',
      };
      for (const [n, b] of Object.entries(parts)) fs.writeFileSync(path.join(out, n), b);
      fs.writeFileSync(
        path.join(out, 'SHA256SUMS'),
        Object.entries(parts)
          .map(([n, b]) => `${sha(b)}  ${n}`)
          .join('\n') + '\n',
      );
      return ok();
    }
    if (cmd === 'restic') {
      assert.equal(opts.env.RESTIC_REPOSITORY, remote);
      const [sub] = args;
      if (sub === 'cat') return fs.existsSync(path.join(remote, 'config')) ? ok('{}') : { status: 10, stdout: '', stderr: 'no repository' };
      if (sub === 'init') return (fs.mkdirSync(remote, { recursive: true }), fs.writeFileSync(path.join(remote, 'config'), '{}'), ok());
      if (sub === 'backup') {
        const from = args.at(-1);
        fs.cpSync(from, path.join(remote, 'snap', from), { recursive: true });
        // The local copy is gone by the time it is read back: the read must come from the remote.
        return ok();
      }
      if (sub === 'forget') return ok();
      if (sub === 'restore') {
        const target = args[args.indexOf('--target') + 1];
        fs.cpSync(path.join(remote, 'snap'), target, { recursive: true });
        if (corrupt) for (const f of fs.globSync(`${target}/**/${corrupt}`)) fs.appendFileSync(f, 'x');
        return ok();
      }
    }
    if (cmd === 'psql') return ok(`${args.includes('beta_restore_check') ? restoredTables : liveTables}\n`);
    if (cmd === 'createdb' || cmd === 'dropdb') return ok();
    if (cmd === 'pg_restore') return ok();
    throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
  };
  const env = { PATH: '/usr/bin', RESTIC_REPOSITORY: remote, RESTIC_PASSWORD_FILE: path.join(dir, 'pw') };
  return { dir, root, state, remote, calls, exec, env, scratch: dir };
}

const NIGHT = Date.parse('2026-12-02T19:30:00Z');

test('a night sends the database and state files off the box encrypted, reads them back from there and restores them', () => {
  const w = world();
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: w.env, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.offBox, 'restic');
  assert.equal(r.readBack, 'off the box');
  assert.equal(r.tables, 42);
  const sent = fs
    .globSync(`${w.remote}/snap/**/files/*.json`)
    .map((f) => path.basename(f))
    .sort();
  assert.deepEqual(sent, ['granted.json', 'invited.json', 'secrets.json', 'testnet-funded.json']);
  assert.ok(fs.globSync(`${w.remote}/snap/**/db-intafaced_local_test.dump`).length === 1, 'the database dump went off the box');
  const dump = w.calls.find((c) => c.cmd === 'sh');
  assert.equal(dump.env.PGPORT, '18460');
  assert.equal(dump.env.PGPASSWORD, 'pw');
  assert.ok(
    w.calls.some((c) => c.cmd === 'restic' && c.args[0] === 'init'),
    'a new repository is made',
  );
  const restore = w.calls.find((c) => c.cmd === 'pg_restore');
  assert.ok(restore.args.includes('beta_restore_check'), 'the dump is restored into the scratch database');
  assert.ok(!restore.args.at(-1).startsWith(path.join(w.root, 'backups')), 'the restore reads the copy read back from off the box');
  assert.equal(w.calls.filter((c) => c.cmd === 'dropdb').length, 2, 'the scratch database is dropped after the check');
  assert.deepEqual(backupLimit(r, NIGHT).state, 'ok');
  assert.deepEqual(JSON.parse(fs.readFileSync(backupPaths(w.root).record, 'utf8')), r);
  assert.equal(fs.readdirSync(w.scratch).filter((n) => n.startsWith('beta-restore-')).length, 0, 'the read-back folder is removed');
});

test('a copy that comes back changed fails the night and says which file', () => {
  const w = world({ corrupt: 'granted.json' });
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: w.env, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, false);
  assert.match(r.error, /granted\.json fails its checksum/);
  assert.equal(backupLimit(r, NIGHT).state, 'warn');
});

test('a dump that comes back changed fails the night', () => {
  const w = world({ corrupt: 'db-intafaced_local_test.dump' });
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: w.env, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, false);
  assert.match(r.error, /db-intafaced_local_test\.dump fails its checksum/);
});

test('a restore that holds fewer tables than the live database fails the night', () => {
  const w = world({ restoredTables: 41 });
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: w.env, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, false);
  assert.match(r.error, /41 tables, the live database 42/);
});

test('a failed dump leaves no half backup, keeps the last good time, and is tried again the same night', () => {
  const good = world();
  runBackup({ root: good.root, state: good.state, now: NIGHT - 86_400_000, env: good.env, exec: good.exec, scratch: good.scratch });
  const bad = { ...world({ dumpFails: true }), root: good.root, state: good.state };
  const r = runBackup({ root: bad.root, state: bad.state, now: NIGHT, env: good.env, exec: bad.exec, scratch: bad.scratch });
  assert.equal(r.ok, false);
  assert.match(r.error, /the database dump failed: pg_dump: connection refused/);
  assert.equal(r.lastOkAt, new Date(NIGHT - 86_400_000).toISOString());
  assert.equal(
    fs.readdirSync(backupPaths(good.root).backups).filter((n) => n.endsWith('.partial')).length,
    1,
    'only the failed attempt is left, as .partial',
  );
  assert.equal(backupDue({ record: r, now: NIGHT + 60_000 }), false, 'not again within the retry wait');
  assert.equal(backupDue({ record: r, now: NIGHT + 2 * 3_600_000 + 1 }), true, 'tried again two hours later');
});

test('with no off-box destination set, the night still backs up and restores locally, and its line warns', () => {
  const w = world();
  const env = { PATH: '/usr/bin' };
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.offBox, 'none');
  assert.equal(r.readBack, 'the local copy');
  const limit = backupLimit(r, NIGHT);
  assert.equal(limit.state, 'warn');
  assert.match(limit.line, /nothing goes off the box: RESTIC_REPOSITORY is not set in ~\/\.intafaced\/beta\/backup\.env/);
});

test('a repository with no password is refused rather than sent unencrypted to an unknown key', () => {
  const w = world();
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: { RESTIC_REPOSITORY: w.remote }, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, false);
  assert.match(r.error, /without RESTIC_PASSWORD_FILE or RESTIC_PASSWORD/);
  assert.equal(w.calls.length, 0);
});

test(`only the newest ${KEEP_LOCAL} backups stay on the box`, () => {
  const w = world();
  for (let d = 5; d >= 0; d -= 1) {
    const r = runBackup({ root: w.root, state: w.state, now: NIGHT - d * 86_400_000, env: w.env, exec: w.exec, scratch: w.scratch });
    assert.equal(r.ok, true, r.error);
  }
  assert.equal(fs.readdirSync(backupPaths(w.root).backups).length, KEEP_LOCAL);
});

test(`a backup is due once a day, at the first round after ${BETA_BACKUP_AT} UTC`, () => {
  const at = (iso) => Date.parse(iso);
  assert.equal(backupDue({ record: null, now: at('2026-12-02T10:00:00Z') }), true, 'the first one runs at once');
  const done = { at: '2026-12-02T19:20:00.000Z', ok: true, lastOkAt: '2026-12-02T19:20:00.000Z' };
  assert.equal(backupDue({ record: done, now: at('2026-12-02T23:00:00Z') }), false);
  assert.equal(backupDue({ record: done, now: at('2026-12-03T19:16:00Z') }), false);
  assert.equal(backupDue({ record: done, now: at('2026-12-03T19:17:00Z') }), true);
  assert.equal(backupLimit(done, at('2026-12-03T21:21:00Z')).state, 'warn', 'a missed night warns');
});

test("the off-box settings are read from the box's own file, and a missing file sets none", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-backup-env-'));
  const file = path.join(dir, 'backup.env');
  assert.deepEqual(readBackupEnv(file), {});
  fs.writeFileSync(file, '# the store\nRESTIC_REPOSITORY=s3:https://s3.example.com/b\nRESTIC_PASSWORD_FILE="/home/x/.pw"\nnot a line\n');
  assert.deepEqual(readBackupEnv(file), { RESTIC_REPOSITORY: 's3:https://s3.example.com/b', RESTIC_PASSWORD_FILE: '/home/x/.pw' });
});

test('a state file the supervisor writes while it is being copied never fails the night: the checksum is of the copy', (t) => {
  const w = world();
  const copy = fs.copyFileSync;
  t.mock.method(fs, 'copyFileSync', (from, to, ...rest) => {
    copy(from, to, ...rest);
    // The invited pass records a new viewer the moment after the copy.
    if (path.basename(from) === 'invited.json')
      fs.writeFileSync(from, JSON.stringify({ tokens: { 'a-b-c': { at: 1 }, 'd-e-f': { at: 2 } } }));
  });
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: w.env, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, true, r.error);
});
