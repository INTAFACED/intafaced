/**
 * THE BETA'S NIGHTLY BACKUP (#12400): the beta's Postgres and the files that say who was invited, granted and funded
 * lived on one disk with no copy. Once a day, at the first round after BETA_BACKUP_AT (UTC), the supervisor
 * (beta-host.mjs serve) runs one backup:
 *
 *   1. the stack's Postgres, every database and its roles, with the backup script the hosted beta uses
 *      (tooling/infra/backup/pg-backup.sh, its own restore test in Docker), and the beta's state files (STATE_FILES),
 *      each with its checksum, into ~/.intafaced/beta/backups/<UTC stamp>/; the newest KEEP_LOCAL are kept;
 *   2. off the box: `restic backup` into the repository ~/.intafaced/beta/backup.env names (readBackupEnv:
 *      RESTIC_REPOSITORY, with RESTIC_PASSWORD_FILE or RESTIC_PASSWORD, and the store's own credentials, restic's own
 *      variables), encrypted by restic with that password; a daily copy is kept for KEEP_DAYS days;
 *   3. the restore test: the copy is read back from where it went (`restic restore` into a scratch folder; the local
 *      copy when nothing is off the box), every checksum is checked, every state file parses, and the database dump is
 *      restored into a scratch database on the stack's own server, whose tables are counted against the live one's,
 *      then dropped.
 *
 * What happened is ~/.intafaced/beta/backup.json; `beta-host.mjs status` prints it with the beta's limits (backupLimit).
 * A backup with no off-box destination set still runs and is read back locally, and its line says `warn` until the
 * owner sets one: a copy on the same disk does not survive the disk.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localPgBin } from '../scripts/local-test-state.mjs';

/** The daily slot (UTC, HH:MM): 19:17 UTC, 03:17 in Bali, the beta's quietest hour and before the 20:00 move. */
export const BETA_BACKUP_AT = '19:17';
/** A backup that failed is tried again at the first round this long after its attempt, the same night. */
const RETRY_AFTER_MS = 2 * 60 * 60_000;
/** A last good backup older than this is `warn`: one night was missed. */
const STALE_AFTER_MS = 26 * 60 * 60_000;
export const KEEP_LOCAL = 3;
const KEEP_DAYS = 14;
/** The beta's state files, in ~/.intafaced/beta: who was invited, granted, funded on the testnet, reported, served. */
const STATE_FILES = ['invited.json', 'granted.json', 'testnet-funded.json', 'reports.json', 'served.json'];
/** The stack's own files a restore needs, in its state folder: the database's roles' and the services' keys. */
const STACK_FILES = ['secrets.json'];
const DB = 'intafaced_local_test';
const DB_ADMIN = 'local_test_admin';
const SCRATCH_DB = 'beta_restore_check';
const RESTIC_TAG = 'intafaced-beta';
const PG_BACKUP = fileURLToPath(new URL('../infra/backup/pg-backup.sh', import.meta.url));

export const backupPaths = (root) => ({ backups: path.join(root, 'backups'), record: path.join(root, 'backup.json') });

const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const stampOf = (ms) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');

/** The start of the latest daily slot `at` (HH:MM, UTC) at or before `now` (ms). */
function backupSlot(now, at = BETA_BACKUP_AT) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at);
  if (!m) throw new Error(`beta: BETA_BACKUP_AT must be HH:MM in UTC, not "${at}"`);
  const day = new Date(now);
  const slot = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Number(m[1]), Number(m[2]));
  return slot <= now ? slot : slot - 86_400_000;
}

/** Whether a backup is due now: none good since the latest slot, and none tried in the last RETRY_AFTER_MS. */
export function backupDue({ record, now, at = BETA_BACKUP_AT }) {
  const slot = backupSlot(now, at);
  const lastOk = Date.parse(record?.lastOkAt ?? '');
  if (Number.isFinite(lastOk) && lastOk >= slot) return false;
  const tried = Date.parse(record?.at ?? '');
  return !(Number.isFinite(tried) && tried >= slot && now - tried < RETRY_AFTER_MS);
}

/** Where the copy goes off the box: restic's own repository variable, or null when the owner has set none. */
function offBoxRepository(env) {
  const repo = String(env.RESTIC_REPOSITORY ?? '').trim();
  if (!repo) return null;
  if (!String(env.RESTIC_PASSWORD_FILE ?? '').trim() && !String(env.RESTIC_PASSWORD ?? ''))
    throw new Error(
      'RESTIC_REPOSITORY is set without RESTIC_PASSWORD_FILE or RESTIC_PASSWORD: the copy would not be encrypted with a known key',
    );
  return repo;
}

/** The stack's Postgres, as its admin: the port from the stack's record, the password from its secrets. */
function pgEnv(state, env) {
  const port = readJson(path.join(state, 'LOCAL-TEST-STACK.json'))?.database?.port;
  const password = readJson(path.join(state, 'secrets.json'))?.pgAdmin;
  if (!port || !password) throw new Error(`the stack in ${state} names no database port or admin password`);
  const bin = localPgBin(env);
  return {
    ...env,
    PATH: `${bin}:${env.PATH ?? '/usr/bin:/bin'}`,
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGUSER: DB_ADMIN,
    PGPASSWORD: password,
    PGDATABASE: 'postgres',
  };
}

const defaultExec = (cmd, args, opts) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

function must(exec, cmd, args, opts, what) {
  const r = exec(cmd, args, opts);
  if (r.status !== 0)
    throw new Error(
      `${what} failed: ${String(r.stderr || r.stdout || r.error?.message || '')
        .trim()
        .split('\n')
        .slice(-3)
        .join(' | ')}`,
    );
  return String(r.stdout ?? '');
}

const tableCount = (exec, env, db) =>
  Number(
    must(
      exec,
      'psql',
      ['-XAtqc', "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')", '--dbname', db],
      { env },
      `counting ${db}'s tables`,
    ).trim(),
  );

/** Write one backup into `backups/<stamp>/` (via `.partial`); returns its folder. */
function writeBackup({ root, state, backups, now, exec, pg }) {
  const stamp = stampOf(now);
  const work = path.join(backups, `${stamp}.partial`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(path.join(work, 'files'), { recursive: true });
  must(exec, 'sh', [PG_BACKUP, '_backup'], { env: { ...pg, BACKUP_DIR: path.join(work, 'pg'), KEEP: '1' } }, 'the database dump');
  const sums = [];
  for (const [dir, names] of [
    [root, STATE_FILES],
    [state, STACK_FILES],
  ])
    for (const name of names) {
      const from = path.join(dir, name);
      if (!fs.existsSync(from)) continue;
      fs.copyFileSync(from, path.join(work, 'files', name));
      fs.chmodSync(path.join(work, 'files', name), 0o600);
      sums.push(`${sha256(path.join(work, 'files', name))}  ${name}`);
    }
  fs.writeFileSync(path.join(work, 'files', 'SHA256SUMS'), `${sums.join('\n')}\n`);
  const done = path.join(backups, stamp);
  fs.renameSync(work, done);
  for (const old of fs
    .readdirSync(backups)
    .filter((n) => /^\d{8}T\d{6}Z(\.partial)?$/.test(n) && n !== stamp)
    .sort()
    .reverse()
    .filter((n, i) => n.endsWith('.partial') || i >= KEEP_LOCAL - 1))
    fs.rmSync(path.join(backups, old), { recursive: true, force: true });
  return done;
}

/** Check a copy read back from where it went: every checksum, every state file, and the dump restored and counted. */
function restoreCheck(copy, { exec = defaultExec, pg, liveTables }) {
  const files = path.join(copy, 'files');
  for (const line of fs.readFileSync(path.join(files, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)) {
    const [sum, name] = line.split(/\s+/);
    if (sha256(path.join(files, name)) !== sum) throw new Error(`the copy's ${name} fails its checksum`);
    JSON.parse(fs.readFileSync(path.join(files, name), 'utf8'));
  }
  const stamps = fs.readdirSync(path.join(copy, 'pg')).filter((n) => /^\d{8}T\d{6}Z$/.test(n));
  if (stamps.length !== 1) throw new Error(`the copy holds ${stamps.length} database dumps, not 1`);
  const dump = path.join(copy, 'pg', stamps[0]);
  for (const line of fs.readFileSync(path.join(dump, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)) {
    const [sum, name] = line.split(/\s+/);
    if (sha256(path.join(dump, name)) !== sum) throw new Error(`the copy's ${name} fails its checksum`);
  }
  exec('dropdb', ['--if-exists', SCRATCH_DB], { env: pg });
  must(exec, 'createdb', [SCRATCH_DB], { env: pg }, 'making the scratch database');
  try {
    must(
      exec,
      'pg_restore',
      ['--no-owner', '--no-acl', '--exit-on-error', '--dbname', SCRATCH_DB, path.join(dump, `db-${DB}.dump`)],
      { env: pg },
      'restoring the dump',
    );
    const tables = tableCount(exec, pg, SCRATCH_DB);
    if (!(tables > 0) || tables !== liveTables)
      throw new Error(`the restored copy holds ${tables} tables, the live database ${liveTables}`);
    return { tables };
  } finally {
    exec('dropdb', ['--if-exists', SCRATCH_DB], { env: pg });
  }
}

/**
 * One backup now: write it, send it off the box, read it back and restore it. Records the outcome in backup.json and
 * returns it; never throws.
 */
export function runBackup({ root, state, now = Date.now(), env = process.env, exec = defaultExec, scratch = os.tmpdir() }) {
  const { backups, record: recordFile } = backupPaths(root);
  const before = readJson(recordFile, {});
  const record = { at: new Date(now).toISOString(), ok: false, lastOkAt: before.lastOkAt ?? null };
  let readBack = null;
  try {
    const repo = offBoxRepository(env);
    const pg = pgEnv(state, env);
    fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
    const liveTables = tableCount(exec, pg, DB);
    const done = writeBackup({ root, state, backups, now, exec, pg });
    record.stamp = path.basename(done);
    let copy = done;
    if (repo) {
      const restic = { env };
      // A new repository is made once; restic's exit code 10 is "no repository there" (restic 0.17 and later).
      const opened = exec('restic', ['cat', 'config'], restic);
      if (opened.status === 10) must(exec, 'restic', ['init'], restic, 'creating the off-box repository');
      else if (opened.status !== 0) must(exec, 'restic', ['cat', 'config'], restic, 'opening the off-box repository');
      must(exec, 'restic', ['backup', '--tag', RESTIC_TAG, '--host', RESTIC_TAG, done], restic, 'sending the copy off the box');
      must(
        exec,
        'restic',
        ['forget', '--tag', RESTIC_TAG, '--group-by', 'tags', '--keep-daily', String(KEEP_DAYS), '--prune'],
        restic,
        'pruning old off-box copies',
      );
      readBack = fs.mkdtempSync(path.join(scratch, 'beta-restore-'));
      must(exec, 'restic', ['restore', 'latest', '--tag', RESTIC_TAG, '--target', readBack], restic, 'reading the copy back');
      copy = path.join(readBack, done);
      record.offBox = 'restic';
    } else record.offBox = 'none';
    record.readBack = repo ? 'off the box' : 'the local copy';
    record.tables = restoreCheck(copy, { exec, pg, liveTables }).tables;
    record.bytes = dirBytes(done);
    record.ok = true;
    record.lastOkAt = record.at;
    if (record.offBox === 'restic') record.lastOffBoxAt = record.at;
  } catch (e) {
    record.error = String(e?.message ?? e).split('\n')[0];
  } finally {
    if (readBack) fs.rmSync(readBack, { recursive: true, force: true });
  }
  if (!record.lastOffBoxAt && before.lastOffBoxAt) record.lastOffBoxAt = before.lastOffBoxAt;
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(`${recordFile}.tmp`, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(`${recordFile}.tmp`, recordFile);
  return record;
}

function dirBytes(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }))
    n += e.isDirectory() ? dirBytes(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size;
  return n;
}

const hhmm = (iso) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** The backup's line among the beta's limits: `ok` only for a good copy off the box within STALE_AFTER_MS. */
export function backupLimit(record, now = Date.now()) {
  const name = 'backup';
  if (!record?.at) return { name, state: 'warn', line: 'backup: none yet; the first runs at the first round after 19:17 UTC' };
  if (!record.ok) return { name, state: 'warn', line: `backup: the last one, ${hhmm(record.at)}, failed: ${record.error}` };
  const age = now - Date.parse(record.lastOkAt);
  if (age > STALE_AFTER_MS) return { name, state: 'warn', line: `backup: the last good one is ${Math.round(age / 3_600_000)} hours old` };
  const what = `${hhmm(record.lastOkAt)}, ${record.tables} tables restored from ${record.readBack}`;
  if (record.offBox !== 'restic')
    return {
      name,
      state: 'warn',
      line: `backup: ${what}, but nothing goes off the box: RESTIC_REPOSITORY is not set in ~/.intafaced/beta/backup.env`,
    };
  return { name, state: 'ok', line: `backup: ${what}` };
}

/**
 * The off-box destination's settings, kept on the box only, outside every checkout: `NAME=value` lines in
 * ~/.intafaced/beta/backup.env (mode 600), restic's own variables (RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE and the
 * store's credentials). Missing: none.
 */
export function readBackupEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const env = {};
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m) env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return env;
}

const backupEnvFile = (root) => path.join(root, 'backup.env');

/** `node tooling/beta/beta-backup.mjs run [--root <dir>]`: one backup now; exit 0 only when it went off the box and read back. */
async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd !== 'run') {
    console.error('usage: beta-backup.mjs run [--root <beta root>]');
    process.exit(2);
  }
  const i = rest.indexOf('--root');
  const root = i >= 0 ? path.resolve(rest[i + 1]) : path.join(os.homedir(), '.intafaced', 'beta');
  const record = runBackup({ root, state: path.join(root, 'state'), env: { ...process.env, ...readBackupEnv(backupEnvFile(root)) } });
  const limit = backupLimit(record);
  console.log(`${new Date().toISOString()} ${limit.state}: ${limit.line}`);
  process.exit(record.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
