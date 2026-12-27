import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const listDir = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

export function localPgBin(env = process.env, { exists = fs.existsSync, list = listDir } = {}) {
  if (env.LOCAL_STACK_PG_BIN) return env.LOCAL_STACK_PG_BIN;
  if (exists('/opt/homebrew/bin/pg_ctl')) return '/opt/homebrew/bin';
  const debian = list('/usr/lib/postgresql')
    .filter((major) => /^\d+$/.test(major))
    .sort((a, b) => Number(b) - Number(a))
    .map((major) => `/usr/lib/postgresql/${major}/bin`)
    .find((bin) => exists(`${bin}/pg_ctl`));
  return debian ?? '/usr/lib/postgresql/16/bin';
}

export function localPgOsUser(env = process.env, uid = process.getuid?.()) {
  return uid === 0 ? env.LOCAL_STACK_PG_USER || 'postgres' : null;
}

import { localStackState } from './local-test-facts.mjs';
import { profileOff } from './local-stack-profile.mjs';
import { builtFileOf } from './one-file.mjs';

export { localStackState };

export const DEFAULT_SERVICES = ['edge', 'identity', 'trade', 'ledger', 'customer'];

export function readKernelStart(pid, { platform = process.platform, read = fs.readFileSync } = {}) {
  if (platform !== 'linux' || !Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    const stat = String(read(`/proc/${pid}/stat`, 'utf8'));
    const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[22 - 3];
    return /^\d+$/.test(ticks ?? '') ? ticks : null;
  } catch {
    return null;
  }
}

function processStartMatches(startedAt, actual, kernelStart) {
  if (typeof kernelStart === 'string' && kernelStart && typeof actual?.kernelStart === 'string') return actual.kernelStart === kernelStart;
  const recorded = typeof startedAt === 'number' ? startedAt : Date.parse(startedAt);
  return Number.isFinite(recorded) && Number.isFinite(actual?.startedAt) && Math.abs(actual.startedAt - recorded) <= 2000;
}

export function processRecordMatches(record, actual) {
  return Boolean(
    Number.isSafeInteger(record?.pid) &&
    record.pid > 0 &&
    Array.isArray(record.argv) &&
    record.argv.length > 0 &&
    record.argv.every((arg) => typeof arg === 'string') &&
    actual?.command === record.argv.join(' ') &&
    processStartMatches(record.startedAt, actual, record.kernelStart),
  );
}

/**
 * What `ps` would say of a process, from the files it reads itself. A start looks sixty times, and each `ps` held everything else up
 * for 10 ms. Undefined where these files don't tell (another system, a process that has ended but isn't cleared away): then `ps` does.
 */
function identityFromProc(pid, { platform = process.platform, read = fs.readFileSync } = {}) {
  if (platform !== 'linux') return undefined;
  try {
    const kernelStart = readKernelStart(pid, { platform, read });
    const command = read(`/proc/${pid}/cmdline`, 'utf8').replace(/\0+$/, '').replaceAll('\0', ' ').trim();
    if (!kernelStart || !command) return undefined;
    // Linux counts a process's start in hundredths of a second since the machine's.
    const bootedAt = Number(/^btime (\d+)$/m.exec(read('/proc/stat', 'utf8'))[1]);
    return { startedAt: (bootedAt + Math.floor(Number(kernelStart) / 100)) * 1000, command, kernelStart };
  } catch (err) {
    return err.code === 'ENOENT' && !fs.existsSync(`/proc/${pid}`) ? null : undefined;
  }
}

/** The name and the parent of any process, or null. Undefined where only `ps` can say. */
export function readProcessParent(pid, { platform = process.platform, read = fs.readFileSync } = {}) {
  if (platform !== 'linux') return undefined;
  try {
    const stat = read(`/proc/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    return { name: stat.slice(stat.indexOf('(') + 1, end), parent: Number(stat.slice(end + 2).split(' ')[1]) };
  } catch {
    return null;
  }
}

export function readProcessIdentity(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const known = identityFromProc(pid);
  if (known !== undefined) return known;
  const ps = spawnSync('ps', ['-p', String(pid), '-o', 'lstart=,command='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  });
  if (ps.status !== 0) return null;
  const match = ps.stdout?.trim().match(/^(\w{3}\s+\w{3}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/);
  return match ? { startedAt: Date.parse(match[1]), command: match[2], kernelStart: readKernelStart(pid) } : null;
}

export function postgresProcessMatches(pgdata, startedAt, actual, kernelStart) {
  return Boolean(
    actual?.command &&
    /^(?:\S*\/)?postgres\s/.test(actual.command) &&
    `${actual.command} `.includes(` -D ${pgdata} `) &&
    processStartMatches(startedAt, actual, kernelStart),
  );
}

const postgresMarkFile = (stateDir) => path.join(stateDir, 'run', 'postgres-mark.json');
export function readPostgresMark(stateDir) {
  try {
    const mark = JSON.parse(fs.readFileSync(postgresMarkFile(stateDir), 'utf8'));
    return Number.isSafeInteger(mark?.pid) && mark.pid > 0 && typeof mark.kernelStart === 'string' && /^\d+$/.test(mark.kernelStart)
      ? { pid: mark.pid, kernelStart: mark.kernelStart }
      : null;
  } catch {
    return null;
  }
}
export function writePostgresMark(stateDir, mark) {
  const file = postgresMarkFile(stateDir);
  if (!mark) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ pid: mark.pid, kernelStart: mark.kernelStart }), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
export const postgresMarkFor = (mark, pid) => (mark && mark.pid === pid ? mark.kernelStart : undefined);

const refuse = (reason) => {
  throw new Error(`refusing: selected local stack is not active (${reason})`);
};

export function assertStackOwnership({
  stateDir,
  marker,
  records,
  postgres,
  postgresMark,
  processes,
  listeners,
  services = DEFAULT_SERVICES,
}) {
  if (marker?.kind !== 'intafaced-local-test-stack' || !path.isAbsolute(marker.repo ?? '')) refuse('invalid marker or checkout');
  const pgdata = path.join(stateDir, 'data', 'postgres');
  const [pgPid, pgDirectory, pgStarted, pgPort] = postgres;
  if (pgDirectory !== pgdata || String(pgPort) !== String(marker.ports?.postgres)) refuse('database directory or port differs');
  const checks = [
    {
      name: 'postgres',
      pid: Number(pgPid),
      port: marker.ports.postgres,
      startedAt: Number(pgStarted) * 1000,
      kernelStart: postgresMarkFor(postgresMark, Number(pgPid)),
      matches: (actual) => postgresProcessMatches(pgdata, Number(pgStarted) * 1000, actual, postgresMarkFor(postgresMark, Number(pgPid))),
    },
  ];
  for (const name of services) {
    const record = records[name];
    const entries =
      name === 'customer'
        ? [
            [path.join(marker.repo, 'tooling', 'scripts', 'local-test-site.mjs'), '__serve-customer'],
            [path.join(marker.repo, 'tooling', 'scripts', 'local-test-stack.mjs'), '__serve-customer'],
          ]
        : [[path.join(marker.repo, 'services', `svc-${name}`, 'dist', 'index.js')]];
    const args = (record?.argv?.slice(1) ?? []).map((arg) => builtFileOf(marker.repo, arg));
    const rustBinary = path.join(marker.repo, 'crates', `svc-${name}`, 'dist', `svc-${name}`);
    const ownBinary = record?.argv?.length === 1 && record.argv[0] === rustBinary;
    const hostEntry = [path.join(marker.repo, 'tooling', 'scripts', 'local-test-host.mjs'), stateDir];
    const ownHost =
      !ownBinary && Array.isArray(record?.argv) && args.length === hostEntry.length && hostEntry.every((value, i) => args[i] === value);
    const ownEntry =
      Boolean(record?.argv) && entries.some((entry) => args.length === entry.length && entry.every((value, i) => args[i] === value));
    if (!ownBinary && !ownHost && !ownEntry) refuse(`${name} checkout differs`);
    checks.push({
      name,
      pid: record.pid,
      port: marker.ports[name],
      startedAt: Date.parse(record.startedAt),
      kernelStart: record.kernelStart,
      matches: (actual) => actual.command === record.argv.join(' '),
    });
  }
  for (const check of checks) {
    const actual = processes.get(check.pid);
    if (!Number.isSafeInteger(check.pid) || check.pid <= 0 || !actual || !check.matches(actual)) refuse(`${check.name} process differs`);
    if (!processStartMatches(check.startedAt, actual, check.kernelStart)) refuse(`${check.name} process was replaced`);
    if (!listeners.get(check.pid)?.has(`127.0.0.1:${check.port}`)) refuse(`${check.name} does not own its loopback port`);
  }
  return { stateDir, marker };
}

export const COMPOSE_RUNTIME = 'compose';
const STACK_ID_RE = /^[0-9a-f]{32}$/;

function readComposeStack(marker, services) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const script = `
    const { createRequire } = require('node:module');
    const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    (async () => {
      const out = { stackId: null, health: {} };
      try {
        const load = createRequire(input.pkg)('postgres');
        const sql = (load.default ?? load)(input.db, { max: 1, ssl: false, connect_timeout: 5, onnotice: () => {} });
        try { out.stackId = (await sql.unsafe("SELECT current_setting('intafaced.tester_stack_id', true) AS id"))[0]?.id ?? null; }
        finally { await sql.end({ timeout: 2 }); }
      } catch (err) { out.dbError = String(err?.code ?? err?.message ?? err); }
      for (const [name, port] of input.services) {
        try { out.health[name] = (await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(5000) })).status; }
        catch { out.health[name] = 0; }
      }
      process.stdout.write(JSON.stringify(out));
    })();`;
  // Decoupled from svc-p2p so compose ownership probes stay on a staying service (project-state decision PR #5314).
  const input = {
    pkg: path.join(repo, 'services', 'svc-identity', 'package.json'),
    db: `postgres://svc_identity:svc_identity@127.0.0.1:${marker.ports.postgres}/${marker.database.name}`,
    services: services.map((name) => [name, marker.ports[name]]),
  };
  const res = spawnSync(process.execPath, ['-e', script], { input: JSON.stringify(input), encoding: 'utf8', timeout: 30_000 });
  try {
    return JSON.parse(res.stdout);
  } catch {
    return { stackId: null, health: {}, dbError: (res.stderr || res.error?.message || 'no answer').slice(0, 200) };
  }
}

function runComposeSql(db, sql) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const script = `
    const { createRequire } = require('node:module');
    const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    (async () => {
      const load = createRequire(input.pkg)('postgres');
      const sql = (load.default ?? load)(input.db, { max: 1, ssl: false, connect_timeout: 5, onnotice: () => {} });
      try {
        const rows = await sql.unsafe(input.sql).values();
        process.stdout.write(JSON.stringify(rows.map((r) => r.map((v) => (v === null ? '' : String(v))))));
      } finally { await sql.end({ timeout: 2 }); }
    })().catch((err) => { process.stderr.write(String(err?.code ?? err?.message ?? err)); process.exit(1); });`;
  const input = { pkg: path.join(repo, 'services', 'svc-identity', 'package.json'), db, sql };
  const res = spawnSync(process.execPath, ['-e', script], { input: JSON.stringify(input), encoding: 'utf8', timeout: 30_000 });
  if (res.status !== 0) throw new Error(`compose database read failed: ${(res.stderr || res.error?.message || 'no answer').slice(0, 300)}`);
  return JSON.parse(res.stdout);
}

export function composeSqlRead(marker, role, sql, { run = runComposeSql } = {}) {
  if (marker?.runtime !== COMPOSE_RUNTIME) refuse('not a compose marker');
  const db = marker.database ?? {};
  if (db.host !== '127.0.0.1' || String(db.port) !== String(marker.ports?.postgres) || !/^\d+$/.test(String(db.port)))
    refuse('compose database is not the marker loopback Postgres');
  if (!/^[A-Za-z0-9_]+$/.test(db.name ?? '')) refuse('compose database is not the marker loopback Postgres');
  if (!/^svc_[a-z0-9_]+$/.test(String(role))) refuse(`"${role}" is not a service role`);
  return run(`postgres://${role}:${role}@127.0.0.1:${db.port}/${db.name}`, sql);
}

export function assertComposeOwnership({ marker, services, read = readComposeStack }) {
  if (marker?.kind !== 'intafaced-local-test-stack' || marker.runtime !== COMPOSE_RUNTIME) refuse('not a compose marker');
  if (!STACK_ID_RE.test(String(marker.stackId ?? ''))) refuse('compose marker has no stack id');
  const db = marker.database ?? {};
  if (
    db.host !== '127.0.0.1' ||
    !/^\d+$/.test(String(db.port)) ||
    String(db.port) !== String(marker.ports?.postgres) ||
    !/^[A-Za-z0-9_]+$/.test(db.name ?? '')
  )
    refuse('compose database is not the marker loopback Postgres');
  for (const name of services) if (!/^\d+$/.test(String(marker.ports?.[name] ?? ''))) refuse(`compose marker has no ${name} port`);
  const seen = read(marker, services);
  if (seen.stackId !== marker.stackId)
    refuse(`the database on 127.0.0.1:${db.port} is not this compose stack's${seen.dbError ? ` (${seen.dbError})` : ''}`);
  for (const name of services) if (seen.health?.[name] !== 200) refuse(`${name} does not answer on its loopback port`);
  return { marker };
}

export function assertActiveLocalStack({ stateDir = localStackState(), services = DEFAULT_SERVICES.filter((n) => !profileOff(n)) } = {}) {
  let marker, records, postgres;
  try {
    marker = JSON.parse(fs.readFileSync(path.join(stateDir, 'LOCAL-TEST-STACK.json'), 'utf8'));
  } catch {
    refuse('missing ownership records');
  }
  if (marker?.runtime === COMPOSE_RUNTIME) {
    const named = services.filter((name) => name !== 'customer');
    return { stateDir, ...assertComposeOwnership({ marker, services: named }) };
  }
  try {
    records = JSON.parse(fs.readFileSync(path.join(stateDir, 'run', 'processes.json'), 'utf8'));
    postgres = fs.readFileSync(path.join(stateDir, 'data', 'postgres', 'postmaster.pid'), 'utf8').split('\n');
  } catch {
    refuse('missing ownership records');
  }
  const pids = [...new Set([Number(postgres[0]), ...services.map((name) => records[name]?.pid)])];
  if (pids.some((pid) => !Number.isSafeInteger(pid) || pid <= 0)) refuse('missing process IDs');
  const ps = spawnSync('ps', ['-p', pids.join(','), '-o', 'pid=,lstart=,command='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  });
  const processes = new Map();
  for (const line of (ps.stdout ?? '').split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/);
    if (match)
      processes.set(Number(match[1]), {
        startedAt: Date.parse(match[2]),
        command: match[3],
        kernelStart: readKernelStart(Number(match[1])),
      });
  }
  const sockets = spawnSync(
    fs.existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof',
    ['-nP', '-a', '-p', pids.join(','), '-iTCP', '-sTCP:LISTEN', '-Fpn'],
    { encoding: 'utf8' },
  );
  if (sockets.error) refuse(`cannot list listening ports (lsof: ${sockets.error.message})`);
  const listeners = new Map();
  let pid;
  for (const line of (sockets.stdout ?? '').split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1));
      listeners.set(pid, new Set());
    } else if (line.startsWith('n') && listeners.has(pid)) listeners.get(pid).add(line.slice(1));
  }
  return assertStackOwnership({
    stateDir,
    marker,
    records,
    postgres,
    postgresMark: readPostgresMark(stateDir),
    processes,
    listeners,
    services,
  });
}

export function localEmailOutboxPath(env = process.env, home = os.homedir()) {
  return path.join(localStackState(home, env), 'email-outbox.log');
}

export function readLatestEmailConfirmToken(text, email) {
  const want = String(email ?? '')
    .trim()
    .toLowerCase();
  let token = null;
  for (const line of String(text ?? '').split('\n')) {
    if (!line.includes('LOCAL-TEST') || !line.includes('purpose=email-confirm')) continue;
    const emailMatch = /(?:^|\s)email=(\S+)/.exec(line);
    const linkMatch = /(?:^|\s)link=(\S+)/.exec(line);
    if (!emailMatch || !linkMatch) continue;
    if (emailMatch[1].toLowerCase() !== want) continue;
    const q = /[?&]token=([^&\s]+)/.exec(linkMatch[1]);
    if (!q?.[1]) continue;
    try {
      token = decodeURIComponent(q[1]);
    } catch {
      token = null;
    }
  }
  return token;
}
