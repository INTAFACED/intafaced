import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { backupLimit, backupPaths, runBackup } from './beta-backup.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');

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

test('a repository with no password is refused rather than sent unencrypted to an unknown key', () => {
  const w = world();
  const r = runBackup({ root: w.root, state: w.state, now: NIGHT, env: { RESTIC_REPOSITORY: w.remote }, exec: w.exec, scratch: w.scratch });
  assert.equal(r.ok, false);
  assert.match(r.error, /without RESTIC_PASSWORD_FILE or RESTIC_PASSWORD/);
  assert.equal(w.calls.length, 0);
});
