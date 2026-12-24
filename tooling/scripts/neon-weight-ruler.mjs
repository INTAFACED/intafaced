#!/usr/bin/env node
/**
 * Weight ruler for INTAFACED's local test stack & beta footprint.
 * Lives ONLY on branch `neon/weight-ruler` — never merged to `main`.
 *
 * Measures load-independent resource counters (CPU seconds, PSS/RSS MB, process count,
 * Postgres transactions/scans/writes, IO bytes written, NATS messages) AND clean-runner
 * wall times across:
 *   1. Cold build + start from clean dist/state -> verified sign-in
 *   2. Startup burst window (t = 0..60s idle)
 *   3. Steady rest window (t = 60..120s idle, nobody on it)
 *   4. Active 1-person trading window (60s: live WS + desk reads + signed order/cancel)
 *   5. Warm stop + start -> verified sign-in
 *   6. Incremental small backend commit -> start & switch -> verified sign-in
 *   7. Incremental small frontend commit -> start -> verified sign-in
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LOCAL_TEST_DEVICE_KEY, STACK_PORTS, localStackState, stackRecords } from './local-test-facts.mjs';
import { hostRequest, hostSocketPath } from './local-test-host.mjs';
import { localPgBin } from './local-test-state.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const STATE = localStackState();
const PG_BIN = localPgBin();
const HOST = '127.0.0.1';
const CUSTOMER_ORIGIN = `http://${HOST}:${STACK_PORTS.customer}`;
const TEST_VENUE_URL = `http://${HOST}:${STACK_PORTS['test-venue']}`;
const NATS_MONITOR_URL = `http://${HOST}:${STACK_PORTS.natsMonitor}`;
const DB_NAME = 'intafaced_local_test';
const DB_ADMIN = 'local_test_admin';

const CLK_TCK = (() => {
  try {
    const n = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim());
    return Number.isFinite(n) && n > 0 ? n : 100;
  } catch {
    return 100;
  }
})();

const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : 0);
const log = (msg) => process.stdout.write(`[ruler ${new Date().toISOString().slice(11, 19)}] ${msg}\n`);

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Runs a command wrapped in Python `os.wait4` / `resource.getrusage(RUSAGE_CHILDREN)` so we capture
 * exact wall seconds AND exact user+system CPU seconds of the entire exited subprocess tree.
 */
function timedExec(cmd, args, { env = process.env, cwd = REPO, label = cmd } = {}) {
  const py = [
    'import json, os, resource, subprocess, sys, time',
    'argv = json.loads(sys.argv[1])',
    't0 = time.monotonic()',
    'p = subprocess.run(argv)',
    'wall = time.monotonic() - t0',
    'ru = resource.getrusage(resource.RUSAGE_CHILDREN)',
    'sys.stderr.write("__RULER_TIMING__" + json.dumps({"code": p.returncode, "wall_s": wall, "cpu_s": ru.ru_utime + ru.ru_stime, "utime_s": ru.ru_utime, "stime_s": ru.ru_stime, "maxrss_kb": ru.ru_maxrss}) + "\\n")',
    'sys.exit(p.returncode)',
  ].join('\n');
  const r = spawnSync('python3', ['-c', py, JSON.stringify([cmd, ...args])], {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const stderrLines = String(r.stderr ?? '').split('\n');
  const marker = stderrLines.findLast((l) => l.startsWith('__RULER_TIMING__'));
  const timing = marker ? JSON.parse(marker.slice('__RULER_TIMING__'.length)) : { code: r.status ?? 1, wall_s: 0, cpu_s: 0 };
  if (r.status !== 0) {
    const outTail = String(r.stdout ?? '')
      .split('\n')
      .slice(-40)
      .join('\n');
    const errTail = stderrLines
      .filter((l) => !l.startsWith('__RULER_TIMING__'))
      .slice(-40)
      .join('\n');
    throw new Error(`${label} failed (exit ${r.status}):\n--- stdout ---\n${outTail}\n--- stderr ---\n${errTail}`);
  }
  return { ...timing, stdout: r.stdout ?? '' };
}

function readProcStat(pid) {
  const raw = readText(`/proc/${pid}/stat`);
  if (!raw) return null;
  const rp = raw.lastIndexOf(')');
  if (rp < 0) return null;
  const comm = raw.slice(raw.indexOf('(') + 1, rp);
  const f = raw.slice(rp + 2).split(' ');
  return {
    pid,
    comm,
    ppid: Number(f[1]),
    utime: Number(f[11]) / CLK_TCK,
    stime: Number(f[12]) / CLK_TCK,
    cutime: Number(f[13]) / CLK_TCK,
    cstime: Number(f[14]) / CLK_TCK,
    threads: Number(f[17]) || 1,
  };
}

function readProcMem(pid) {
  const rollup = readText(`/proc/${pid}/smaps_rollup`);
  if (rollup) {
    const pick = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)\\s+kB`, 'm').exec(rollup)?.[1] ?? 0);
    return { rss_kb: pick('Rss'), pss_kb: pick('Pss'), private_dirty_kb: pick('Private_Dirty'), swap_pss_kb: pick('SwapPss') };
  }
  const status = readText(`/proc/${pid}/status`);
  if (!status) return { rss_kb: 0, pss_kb: 0, private_dirty_kb: 0, swap_pss_kb: 0 };
  const rss = Number(/^VmRSS:\s+(\d+)\s+kB/m.exec(status)?.[1] ?? 0);
  return { rss_kb: rss, pss_kb: rss, private_dirty_kb: 0, swap_pss_kb: 0 };
}

function readProcIo(pid) {
  const raw = readText(`/proc/${pid}/io`);
  if (!raw) return { write_bytes: 0, wchar: 0, syscw: 0 };
  const pick = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(raw)?.[1] ?? 0);
  return { write_bytes: pick('write_bytes'), wchar: pick('wchar'), syscw: pick('syscw') };
}

function readProcCmd(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`).toString('utf8').replaceAll('\0', ' ').trim();
  } catch {
    return '';
  }
}

function parseDockerMemBytes(str) {
  const m = /^([\d.]+)\s*(B|KiB|MiB|GiB|kB|MB|GB)/i.exec(String(str ?? '').trim());
  if (!m) return 0;
  const val = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult =
    unit === 'gib'
      ? 1024 ** 3
      : unit === 'mib'
        ? 1024 ** 2
        : unit === 'kib'
          ? 1024
          : unit === 'gb'
            ? 1e9
            : unit === 'mb'
              ? 1e6
              : unit === 'kb'
                ? 1e3
                : 1;
  return val * mult;
}

function snapshotDockerAnvil() {
  const r = spawnSync('docker', ['ps', '-q', '--filter', 'ancestor=ghcr.io/foundry-rs/foundry:v1.5.1'], { encoding: 'utf8' });
  const r2 = spawnSync('docker', ['ps', '-q', '--filter', 'ancestor=ghcr.io/foundry-rs/foundry:v1.9.0'], { encoding: 'utf8' });
  const ids = [...new Set(`${r.stdout ?? ''}\n${r2.stdout ?? ''}`.split(/\s+/).filter(Boolean))];
  if (!ids.length) return [];
  const stats = spawnSync('docker', ['stats', '--no-stream', '--format', '{{.ID}}\t{{.MemUsage}}\t{{.CPUPerc}}', ...ids], {
    encoding: 'utf8',
  });
  if (stats.status !== 0) return [];
  const out = [];
  for (const line of String(stats.stdout ?? '')
    .trim()
    .split('\n')
    .filter(Boolean)) {
    const [id, memUsage] = line.split('\t');
    const used = parseDockerMemBytes(String(memUsage ?? '').split('/')[0]);
    // Also read top-level container PID from docker inspect so we get exact CPU-s if readable.
    const insp = spawnSync('docker', ['inspect', '--format', '{{.State.Pid}}', id], { encoding: 'utf8' });
    const pid = Number(String(insp.stdout ?? '').trim());
    let cpu = 0;
    let io = { write_bytes: 0, wchar: 0, syscw: 0 };
    if (Number.isInteger(pid) && pid > 0) {
      const st = readProcStat(pid);
      if (st) cpu = st.utime + st.stime + st.cutime + st.cstime;
      io = readProcIo(pid);
    }
    out.push({
      pid: pid || -1,
      name: `anvil-container-${id.slice(0, 8)}`,
      kind: 'app',
      rss_kb: Math.round(used / 1024),
      pss_kb: Math.round(used / 1024),
      private_dirty_kb: Math.round(used / 1024),
      threads: 1,
      cpu_s: cpu,
      reaped_cpu_s: 0,
      write_bytes: io.write_bytes,
      wchar: io.wchar,
    });
  }
  return out;
}

function snapshotProcesses() {
  const allStats = new Map();
  const children = new Map();
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    const st = readProcStat(pid);
    if (!st) continue;
    allStats.set(pid, st);
    const list = children.get(st.ppid) ?? [];
    list.push(pid);
    children.set(st.ppid, list);
  }
  const descendants = (rootPid) => {
    const seen = new Set();
    const queue = [rootPid];
    while (queue.length) {
      const cur = queue.shift();
      if (!allStats.has(cur) || seen.has(cur)) continue;
      seen.add(cur);
      for (const ch of children.get(cur) ?? []) queue.push(ch);
    }
    return [...seen];
  };

  const procs = [];
  const seenPids = new Set();
  const addPid = (pid, name, kind) => {
    if (seenPids.has(pid) || !allStats.has(pid)) return;
    seenPids.add(pid);
    const st = allStats.get(pid);
    const mem = readProcMem(pid);
    const io = readProcIo(pid);
    procs.push({
      pid,
      name,
      kind,
      rss_kb: mem.rss_kb,
      pss_kb: mem.pss_kb,
      private_dirty_kb: mem.private_dirty_kb,
      threads: st.threads,
      cpu_s: st.utime + st.stime,
      reaped_cpu_s: st.cutime + st.cstime,
      write_bytes: io.write_bytes,
      wchar: io.wchar,
      cmd: readProcCmd(pid).slice(0, 140),
    });
  };

  // 1. Postgres postmaster + all its backends/workers
  const pgPidRaw = readText(path.join(STATE, 'data', 'postgres', 'postmaster.pid'))?.split('\n')[0];
  const pgRoot = Number(pgPidRaw);
  if (Number.isInteger(pgRoot) && pgRoot > 0) {
    for (const pid of descendants(pgRoot)) {
      const cmd = readProcCmd(pid);
      const label =
        pid === pgRoot ? 'postgres:postmaster' : cmd.startsWith('postgres:') ? cmd.split(/\s+/).slice(0, 2).join(' ') : 'postgres:child';
      addPid(pid, label, 'pg');
    }
  }

  // 2. Every process in processes.json + all its descendants (handles consolidated host, chain children, etc.)
  const recs = stackRecords(STATE);
  const byPid = new Map();
  for (const [name, rec] of Object.entries(recs)) {
    if (!Number.isInteger(rec?.pid) || rec.pid <= 0) continue;
    const names = byPid.get(rec.pid) ?? [];
    names.push(name);
    byPid.set(rec.pid, names);
  }
  for (const [rootPid, names] of byPid) {
    const rootLabel = names.length === 1 ? names[0] : `host(${names.length})`;
    for (const pid of descendants(rootPid)) {
      const label = pid === rootPid ? rootLabel : `${rootLabel}:child(${allStats.get(pid)?.comm ?? pid})`;
      addPid(pid, label, 'app');
    }
  }

  // 3. Catch Docker anvil containers if running outside the process tree
  for (const d of snapshotDockerAnvil()) {
    if (d.pid > 0 && seenPids.has(d.pid)) continue;
    procs.push(d);
  }

  const sumBy = (kind) => {
    const list = procs.filter((p) => kind === 'total' || p.kind === kind);
    return {
      procs: list.length,
      threads: list.reduce((a, p) => a + p.threads, 0),
      rss_mb: round(list.reduce((a, p) => a + p.rss_kb, 0) / 1024, 1),
      pss_mb: round(list.reduce((a, p) => a + p.pss_kb, 0) / 1024, 1),
      cpu_s: round(
        list.reduce((a, p) => a + p.cpu_s + p.reaped_cpu_s, 0),
        3,
      ),
      write_bytes: list.reduce((a, p) => a + p.write_bytes, 0),
      wchar: list.reduce((a, p) => a + p.wchar, 0),
    };
  };

  return {
    at: Date.now(),
    procs,
    app: sumBy('app'),
    pg: sumBy('pg'),
    total: sumBy('total'),
  };
}

function queryPgStats() {
  const secrets = readJson(path.join(STATE, 'secrets.json'));
  if (!secrets?.pgAdmin) return null;
  const sql = `SELECT json_build_object(
    'xacts', (SELECT xact_commit + xact_rollback FROM pg_stat_database WHERE datname = current_database()),
    'blks_read', (SELECT blks_read FROM pg_stat_database WHERE datname = current_database()),
    'blks_hit', (SELECT blks_hit FROM pg_stat_database WHERE datname = current_database()),
    'tup_returned', (SELECT tup_returned FROM pg_stat_database WHERE datname = current_database()),
    'tup_fetched', (SELECT tup_fetched FROM pg_stat_database WHERE datname = current_database()),
    'tup_writes', (SELECT tup_inserted + tup_updated + tup_deleted FROM pg_stat_database WHERE datname = current_database()),
    'scans', (SELECT COALESCE(SUM(seq_scan + idx_scan), 0) FROM pg_stat_all_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')),
    'backends', (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()),
    'idle_backends', (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle')
  )::text;`;
  const r = spawnSync(`${PG_BIN}/psql`, ['-X', '-At', '-c', sql], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PGHOST: HOST,
      PGPORT: String(STACK_PORTS.postgres),
      PGUSER: DB_ADMIN,
      PGPASSWORD: secrets.pgAdmin,
      PGDATABASE: DB_NAME,
    },
  });
  if (r.status !== 0) return null;
  try {
    return JSON.parse(r.stdout.trim());
  } catch {
    return null;
  }
}

async function queryNatsStats() {
  try {
    const [varzRes, jszRes] = await Promise.all([
      fetch(`${NATS_MONITOR_URL}/varz`, { signal: AbortSignal.timeout(2000) }),
      fetch(`${NATS_MONITOR_URL}/jsz`, { signal: AbortSignal.timeout(2000) }),
    ]);
    const varz = await varzRes.json();
    const jsz = await jszRes.json();
    return {
      in_msgs: varz.in_msgs ?? 0,
      out_msgs: varz.out_msgs ?? 0,
      in_bytes: varz.in_bytes ?? 0,
      out_bytes: varz.out_bytes ?? 0,
      connections: varz.connections ?? 0,
      streams: jsz.streams ?? 0,
      consumers: jsz.consumers ?? 0,
    };
  } catch {
    return null;
  }
}

function stateDiskBytes() {
  const r = spawnSync('du', ['-sb', STATE], { encoding: 'utf8' });
  return r.status === 0 ? Number(r.stdout.split(/\s+/)[0]) || 0 : 0;
}

function diffSnapshots(before, after, durationS) {
  const byPidBefore = new Map(before.procs.map((p) => [p.pid, p]));
  const perName = new Map();
  let appCpuDelta = 0;
  let pgCpuDelta = 0;
  let writeBytesDelta = 0;
  let wcharDelta = 0;

  for (const p of after.procs) {
    const prev = byPidBefore.get(p.pid);
    const dCpu = Math.max(0, p.cpu_s + p.reaped_cpu_s - (prev ? prev.cpu_s + prev.reaped_cpu_s : 0));
    const dWrite = Math.max(0, p.write_bytes - (prev ? prev.write_bytes : 0));
    const dWchar = Math.max(0, p.wchar - (prev ? prev.wchar : 0));
    if (p.kind === 'pg') pgCpuDelta += dCpu;
    else appCpuDelta += dCpu;
    writeBytesDelta += dWrite;
    wcharDelta += dWchar;

    const bucket = perName.get(p.name) ?? {
      name: p.name,
      kind: p.kind,
      count: 0,
      threads: 0,
      pss_mb: 0,
      rss_mb: 0,
      cpu_s: 0,
      wchar_mb: 0,
    };
    bucket.count += 1;
    bucket.threads += p.threads;
    bucket.pss_mb += p.pss_kb / 1024;
    bucket.rss_mb += p.rss_kb / 1024;
    bucket.cpu_s += dCpu;
    bucket.wchar_mb += dWchar / (1024 * 1024);
    perName.set(p.name, bucket);
  }
  const totalCpuDelta = appCpuDelta + pgCpuDelta;
  const factor = durationS > 0 ? 60 / durationS : 1;
  const breakdown = [...perName.values()].map((b) => ({
    ...b,
    pss_mb: round(b.pss_mb, 1),
    rss_mb: round(b.rss_mb, 1),
    cpu_s_per_min: round(b.cpu_s * factor, 2),
    pct_core: round((b.cpu_s / Math.max(1, durationS)) * 100, 2),
    wchar_mb_per_min: round(b.wchar_mb * factor, 2),
  }));

  return {
    duration_s: round(durationS, 1),
    cpu_s_per_min: round(totalCpuDelta * factor, 2),
    app_cpu_s_per_min: round(appCpuDelta * factor, 2),
    pg_cpu_s_per_min: round(pgCpuDelta * factor, 2),
    pct_of_one_core: round((totalCpuDelta / Math.max(1, durationS)) * 100, 2),
    write_mb_per_min: round((writeBytesDelta / (1024 * 1024)) * factor, 2),
    wchar_mb_per_min: round((wcharDelta / (1024 * 1024)) * factor, 2),
    end_mem: { app: after.app, pg: after.pg, total: after.total },
    top_by_pss: [...breakdown].sort((a, b) => b.pss_mb - a.pss_mb).slice(0, 12),
    top_by_cpu: [...breakdown].sort((a, b) => b.cpu_s_per_min - a.cpu_s_per_min).slice(0, 12),
  };
}

function diffPg(a, b, durationS) {
  if (!a || !b) return null;
  const factor = durationS > 0 ? 60 / durationS : 1;
  return {
    xacts_per_min: Math.round(Math.max(0, b.xacts - a.xacts) * factor),
    scans_per_min: Math.round(Math.max(0, b.scans - a.scans) * factor),
    tup_writes_per_min: Math.round(Math.max(0, b.tup_writes - a.tup_writes) * factor),
    tup_fetched_per_min: Math.round(Math.max(0, b.tup_fetched - a.tup_fetched) * factor),
    backends: b.backends,
    idle_backends: b.idle_backends,
  };
}

function diffNats(a, b, durationS) {
  if (!a || !b) return null;
  const factor = durationS > 0 ? 60 / durationS : 1;
  return {
    in_msgs_per_min: Math.round(Math.max(0, b.in_msgs - a.in_msgs) * factor),
    out_msgs_per_min: Math.round(Math.max(0, b.out_msgs - a.out_msgs) * factor),
    connections: b.connections,
    streams: b.streams,
    consumers: b.consumers,
  };
}

function readSignupCode(email) {
  const file = path.join(STATE, 'email-outbox.log');
  const text = readText(file);
  if (!text) return null;
  const lines = text.split('\n').filter((l) => l.includes('purpose=signup-code ') && l.includes(` email=${email} `));
  const last = lines.at(-1);
  return last ? (/\bcode=(\d{6})\b/.exec(last)?.[1] ?? null) : null;
}

async function fetchJson(url, opts = {}) {
  const send = () => fetch(url, { ...opts, headers: { connection: 'close', ...opts.headers } });
  const res = await send().catch((err) => {
    if (err?.cause?.code === 'UND_ERR_SOCKET') return send();
    throw err;
  });
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: res.status, body };
}

async function signUpAndSignIn() {
  const t0 = performance.now();
  const page = await fetch(`${CUSTOMER_ORIGIN}/`);
  const html = await page.text();
  if (page.status !== 200 || !html.includes('<html')) {
    throw new Error(`Customer / failed: HTTP ${page.status}`);
  }
  const suffix = `${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
  const handle = `ruler${suffix}`;
  const email = `${handle}@local-test.invalid`;
  const password = `TEST-${crypto.randomBytes(9).toString('base64url')}-9a`;

  const authHeaders = {
    'content-type': 'application/json',
    origin: CUSTOMER_ORIGIN,
    cookie: `ifc_dk=${LOCAL_TEST_DEVICE_KEY}`,
  };

  const reqCode = await fetchJson(`${CUSTOMER_ORIGIN}/api/identity/trpc/auth.loginCodeRequest`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ identifier: email }),
  });
  if (reqCode.status !== 200) throw new Error(`loginCodeRequest failed: ${reqCode.status} ${JSON.stringify(reqCode.body).slice(0, 200)}`);
  const flowId = reqCode.body?.result?.data?.flowId;

  let code = null;
  for (let i = 0; i < 80; i++) {
    code = readSignupCode(email);
    if (code) break;
    await delay(100);
  }
  if (!code) throw new Error(`signup code never arrived for ${email}`);

  const withCode = await fetchJson(`${CUSTOMER_ORIGIN}/api/identity/trpc/auth.loginWithCode`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ flowId, code }),
  });
  if (withCode.status !== 200 || withCode.body?.result?.data?.next !== 'about_you') {
    throw new Error(`loginWithCode failed: ${withCode.status} ${JSON.stringify(withCode.body).slice(0, 200)}`);
  }
  const opened = withCode.body.result.data;

  const finished = await fetchJson(`${CUSTOMER_ORIGIN}/api/identity/trpc/auth.signUpFinish`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      flowId: opened.flowId,
      ticket: opened.ticket,
      email,
      legalName: 'TEST Ruler',
      handle,
      password,
      country: 'DE',
      usPerson: false,
      dateOfBirth: '1990-05-01',
      accountType: 'individual',
    }),
  });
  if (finished.status !== 200) throw new Error(`signUpFinish failed: ${finished.status} ${JSON.stringify(finished.body).slice(0, 200)}`);

  const session = await verifySignIn({ email, password });
  return { email, password, ...session, wall_s: round((performance.now() - t0) / 1000, 3) };
}

async function verifySignIn(who) {
  const t0 = performance.now();
  const getRoot = () => fetch(`${CUSTOMER_ORIGIN}/`, { headers: { connection: 'close' } });
  const page = await getRoot().catch((err) => {
    if (err?.cause?.code === 'UND_ERR_SOCKET') return getRoot();
    throw err;
  });
  if (page.status !== 200) throw new Error(`Customer / HTTP ${page.status}`);
  await page.text();
  const login = await fetchJson(`${CUSTOMER_ORIGIN}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: CUSTOMER_ORIGIN,
      cookie: `ifc_dk=${LOCAL_TEST_DEVICE_KEY}`,
    },
    body: JSON.stringify({ deviceKey: LOCAL_TEST_DEVICE_KEY, identifier: who.email, password: who.password }),
  });
  const token = login.body?.result?.data?.accessToken;
  if (login.status !== 200 || !token) {
    throw new Error(`auth.login failed: ${login.status} ${JSON.stringify(login.body).slice(0, 200)}`);
  }
  const markets = await fetchJson(`${CUSTOMER_ORIGIN}/api/v1/venue/markets`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (markets.status !== 200) {
    throw new Error(`GET /api/v1/venue/markets failed: ${markets.status} ${JSON.stringify(markets.body).slice(0, 200)}`);
  }
  const firstMarket = Array.isArray(markets.body?.value) ? markets.body.value[0]?.symbol : null;
  return { token, userId: login.body.result.data.userId, firstMarket, wall_s: round((performance.now() - t0) / 1000, 3) };
}

async function runTradingWorkload(session, durationS = 60) {
  const headers = { authorization: `Bearer ${session.token}` };
  const latencies = [];
  let okCount = 0;
  let errCount = 0;
  let wsMessages = 0;
  let ordersSent = 0;

  // Connect public & private WebSockets (just like a trader with the desk open)
  const sockets = [];
  const openWs = (wsUrl, onOpen) => {
    try {
      const ws = new WebSocket(wsUrl);
      ws.addEventListener('open', () => onOpen?.(ws));
      ws.addEventListener('message', () => {
        wsMessages += 1;
      });
      ws.addEventListener('error', () => {});
      sockets.push(ws);
    } catch {}
  };
  const symbol = session.firstMarket || 'BTC-USD';
  openWs(`ws://${HOST}:${STACK_PORTS.customer}/ws/stream`, (ws) => {
    try {
      ws.send(JSON.stringify({ op: 'subscribe', channel: 'ticker', market: symbol }));
      ws.send(JSON.stringify({ op: 'subscribe', channel: 'book', market: symbol }));
    } catch {}
  });
  openWs(`ws://${HOST}:${STACK_PORTS.customer}/ws/private/stream?access_token=${encodeURIComponent(session.token)}`);

  // Set up a local TEST wallet + deposit on test-venue sim so we can place & cancel real signed orders
  let wallet = null;
  let venueId = null;
  let orderSymbol = symbol;
  let orderPrice = '50000';
  let orderAmount = '0.001';
  let lastOrderErr = null;
  try {
    const reqTrade = createRequire(path.join(REPO, 'services', 'svc-trade', 'package.json'));
    const { privateKeyToAccount } = await import(pathToFileURL(reqTrade.resolve('viem/accounts')).href);
    const { encodeVenueWire } = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-contracts', 'dist', 'index.js')).href);
    const { parseAmount } = await import(pathToFileURL(path.join(REPO, 'packages', 'ledger-client', 'dist', 'index.js')).href);
    const pk = `0x${crypto.randomBytes(32).toString('hex')}`;
    wallet = privateKeyToAccount(pk);
    const vInfo = await fetchJson(`${TEST_VENUE_URL}/venue`);
    venueId = vInfo.body?.venue?.id ?? null;
    if (venueId) {
      const depBody = encodeVenueWire({
        account: { venueId, owner: wallet.address.toLowerCase(), subAccount: null },
        asset: 'USDC',
        amount: parseAmount('100000'),
        depositRef: `84532:0x${crypto.randomBytes(32).toString('hex')}:0`,
      });
      await fetchJson(`${TEST_VENUE_URL}/test/deposit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(depBody),
      });
      const mkts = await fetchJson(`${CUSTOMER_ORIGIN}/api/v1/venue/markets`, { headers });
      const list = Array.isArray(mkts.body?.value)
        ? mkts.body.value
        : Array.isArray(mkts.body?.markets)
          ? mkts.body.markets
          : Array.isArray(mkts.body)
            ? mkts.body
            : [];
      const spot = list.find((m) => m.kind === 'spot' && m.quoteAsset === 'USDC') ?? list.find((m) => m.kind === 'spot') ?? list[0];
      if (spot?.symbol) {
        orderSymbol = spot.symbol;
        const bp = await fetchJson(`${CUSTOMER_ORIGIN}/api/v1/venue/best-prices?symbol=${encodeURIComponent(orderSymbol)}`, { headers });
        const bid = Number(bp.body?.value?.bid ?? bp.body?.bid ?? bp.body?.value?.mark ?? bp.body?.mark ?? 0);
        if (Number.isFinite(bid) && bid > 10) orderPrice = String(Math.max(1, Math.floor(bid * 0.85)));
        if (spot.minSize && Number(spot.minSize) > 0) orderAmount = String(spot.minSize);
      }
      // Connect venue wallet via svc-protocol
      const ch = await fetchJson(`${CUSTOMER_ORIGIN}/api/protocol/trpc/venueWallet.challenge`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ address: wallet.address, origin: CUSTOMER_ORIGIN }),
      });
      if (ch.status === 200 && ch.body?.result?.data?.message) {
        const sig = await wallet.signMessage({ message: ch.body.result.data.message });
        await fetchJson(`${CUSTOMER_ORIGIN}/api/protocol/trpc/venueWallet.open`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ challenge: ch.body.result.data.challenge, signature: sig }),
        });
      }
    }
  } catch (err) {
    lastOrderErr = String(err?.message ?? err).slice(0, 120);
    wallet = null;
  }

  const hit = async (route, opts = {}) => {
    const t0 = performance.now();
    try {
      const res = await fetch(`${CUSTOMER_ORIGIN}${route}`, { headers: { ...headers, ...opts.headers }, ...opts });
      await res.arrayBuffer();
      latencies.push(performance.now() - t0);
      if (res.status >= 200 && res.status < 400) okCount += 1;
      else errCount += 1;
    } catch {
      errCount += 1;
    }
  };

  const endAt = Date.now() + durationS * 1000;
  let tick = 0;
  while (Date.now() < endAt) {
    tick += 1;
    const batch = [
      hit('/api/v1/venue/tickers'),
      hit(`/api/v1/venue/best-prices?symbol=${encodeURIComponent(symbol)}`),
      hit('/api/v1/venue/markets'),
      hit('/api/v1/venue/market-states'),
    ];
    if (tick % 2 === 0) {
      batch.push(
        hit(`/api/v1/venue/chart-candles?symbol=${encodeURIComponent(symbol)}&interval=1m&limit=100`),
        hit('/api/v1/venue/status'),
        hit('/api/v1/account/balance'),
      );
      if (wallet) {
        const owner = wallet.address.toLowerCase();
        batch.push(
          hit(`/api/v1/venue/balances?owner=${owner}`),
          hit(`/api/v1/venue/positions?owner=${owner}`),
          hit(`/api/v1/venue/orders?owner=${owner}`),
        );
      }
    }
    await Promise.all(batch);

    // Every 5th tick (~10s), place a real signed far-away limit order and cancel it
    if (wallet && venueId && tick % 5 === 1) {
      try {
        const owner = wallet.address.toLowerCase();
        const clientOrderKey = `order:${owner}:ruler:${tick}:${Date.now()}`;
        const prep = await fetchJson(`${CUSTOMER_ORIGIN}/api/v1/venue/prepare`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            owner,
            signer: { role: 'owner', address: owner },
            intent: {
              kind: 'place_order',
              symbol: orderSymbol,
              side: 'buy',
              type: 'limit',
              price: orderPrice,
              amount: orderAmount,
              timeInForce: 'GTC',
              reduceOnly: false,
              clientOrderKey,
              builderFee: null,
            },
          }),
        });
        if (prep.status === 200 && prep.body?.prepared?.typedData) {
          const td = prep.body.prepared.typedData;
          const signature = await wallet.signTypedData({
            domain: td.domain,
            types: td.types,
            primaryType: td.primaryType,
            message: td.message,
          });
          const sub = await fetchJson(`${CUSTOMER_ORIGIN}/api/v1/venue/submit`, {
            method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({
              actionKey: prep.body.actionKey,
              signature: { digest: prep.body.prepared.digest, signature, signedBy: owner },
            }),
          });
          if (sub.status === 200) ordersSent += 1;
          else lastOrderErr = `submit:${sub.status}:${sub.body?.intafacedCode ?? sub.body?.error ?? ''}`;
        } else {
          lastOrderErr = `prep:${prep.status}:${prep.body?.intafacedCode ?? prep.body?.error ?? ''}`;
        }
      } catch (err) {
        lastOrderErr = String(err?.message ?? err).slice(0, 120);
      }
    }

    const wait = Math.min(2000, Math.max(0, endAt - Date.now()));
    if (wait > 0) await delay(wait);
  }

  for (const ws of sockets) {
    try {
      ws.close();
    } catch {}
  }

  latencies.sort((a, b) => a - b);
  const pct = (p) => (latencies.length ? round(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))], 1) : 0);
  return {
    ok: okCount,
    err: errCount,
    ws_msgs: wsMessages,
    orders_sent: ordersSent,
    ...(lastOrderErr ? { order_err: lastOrderErr } : {}),
    p50_ms: pct(0.5),
    p95_ms: pct(0.95),
  };
}

async function measureWindow(label, durationS, work = null) {
  log(`${label}: measuring for ${durationS}s...`);
  const t0 = performance.now();
  const proc0 = snapshotProcesses();
  const pg0 = queryPgStats();
  const nats0 = await queryNatsStats();
  const disk0 = stateDiskBytes();

  let workResult = null;
  if (work) workResult = await work(durationS);
  else await delay(durationS * 1000);

  const elapsedS = (performance.now() - t0) / 1000;
  const proc1 = snapshotProcesses();
  const pg1 = queryPgStats();
  const nats1 = await queryNatsStats();
  const disk1 = stateDiskBytes();

  const procDiff = diffSnapshots(proc0, proc1, elapsedS);
  return {
    ...procDiff,
    pg: diffPg(pg0, pg1, elapsedS),
    nats: diffNats(nats0, nats1, elapsedS),
    disk_delta_mb: round((disk1 - disk0) / (1024 * 1024), 2),
    ...(workResult ? { workload: workResult } : {}),
  };
}

function cleanOutputsForCold() {
  const patterns = [
    ...fs.readdirSync(path.join(REPO, 'packages')).map((d) => path.join(REPO, 'packages', d, 'dist')),
    ...fs.readdirSync(path.join(REPO, 'services')).map((d) => path.join(REPO, 'services', d, 'dist')),
    path.join(REPO, 'apps', 'customer', 'dist'),
    path.join(REPO, 'apps', 'invitation', 'dist'),
  ];
  for (const dir of patterns) fs.rmSync(dir, { recursive: true, force: true });
  if (fs.existsSync(STATE)) {
    for (const entry of fs.readdirSync(STATE)) {
      if (entry === 'cargo-target') continue;
      fs.rmSync(path.join(STATE, entry), { recursive: true, force: true });
    }
  }
}

function rustBinsPresent() {
  const crates = ['svc-ledger', 'svc-bank', 'svc-agents', 'svc-tax', 'svc-dex'];
  return crates.every((c) => fs.existsSync(path.join(REPO, 'crates', c, 'dist', c)));
}

function makeTempCommit(relFile, tag) {
  const full = path.join(REPO, relFile);
  const orig = fs.readFileSync(full, 'utf8');
  fs.writeFileSync(full, `${orig}\n// neon-weight-ruler-touch ${tag}\n`);
  execFileSync('git', ['add', relFile], { cwd: REPO });
  execFileSync(
    'git',
    ['-c', 'user.name=Ruler', '-c', 'user.email=ruler@local-test.invalid', 'commit', '--no-verify', '-m', `ruler: ${tag}`],
    {
      cwd: REPO,
      stdio: 'ignore',
    },
  );
}

function resetGitTo(sha) {
  execFileSync('git', ['reset', '--hard', sha], { cwd: REPO, stdio: 'ignore' });
}

function formatMarkdown(report) {
  const { meta, cold, burst, rest, trading, warm_restart, inc_backend_start, inc_backend_switch, inc_frontend_start } = report;
  const pass = (ok) => (ok ? 'PASS' : 'FAIL');
  const lines = [
    `## Neon Weight Ruler — \`${meta.profile}\` (\`${meta.sha.slice(0, 9)}\`)`,
    '',
    `Host: ${meta.cpus} CPUs, ${meta.mem_gb} GB RAM | Rust bins pre-cached: \`${meta.rust_bins_cached}\` | Date: ${meta.at}`,
    '',
    '### Targets & Headline Numbers',
    '',
    '| Metric | Measured | Target | Status |',
    '|---|---:|---:|:---:|',
    `| **1a. Cold commit -> sign-in** (build + start + sign-in) | **${cold.total_wall_s}s** wall / ${cold.total_cpu_s}s CPU (build ${cold.build_wall_s}s, start ${cold.start_wall_s}s, sign-in ${cold.signin_wall_s}s) | < 15.0s | ${pass(cold.total_wall_s < 15)} |`,
    `| **1b. Incremental small backend commit -> sign-in (\`start\`)** | **${inc_backend_start.total_wall_s}s** wall / ${inc_backend_start.total_cpu_s}s CPU | < 4.0s | ${pass(inc_backend_start.total_wall_s < 4)} |`,
    `| **1c. Incremental small backend commit -> sign-in (\`switch\`)** | **${inc_backend_switch.total_wall_s}s** wall (build ${inc_backend_switch.build_wall_s}s, switch ${inc_backend_switch.switch_wall_s}s) / ${inc_backend_switch.total_cpu_s}s CPU | < 4.0s | ${pass(inc_backend_switch.total_wall_s < 4)} |`,
    `| **1d. Incremental small frontend commit -> sign-in (\`start\`)** | **${inc_frontend_start.total_wall_s}s** wall / ${inc_frontend_start.total_cpu_s}s CPU | < 4.0s | ${pass(inc_frontend_start.total_wall_s < 4)} |`,
    `| **1e. Warm stop -> start -> sign-in (no code change)** | **${warm_restart.total_wall_s}s** wall / ${warm_restart.total_cpu_s}s CPU | < 4.0s | ${pass(warm_restart.total_wall_s < 4)} |`,
    `| **2. Whole app memory at rest (PSS / RSS, Postgres incl.)** | **${rest.end_mem.total.pss_mb} MB** PSS / ${rest.end_mem.total.rss_mb} MB RSS (${rest.end_mem.total.procs} procs) | < 400 MB | ${pass(rest.end_mem.total.pss_mb < 400)} |`,
    `| &nbsp;&nbsp;↳ App processes | ${rest.end_mem.app.pss_mb} MB PSS / ${rest.end_mem.app.rss_mb} MB RSS (${rest.end_mem.app.procs} procs, ${rest.end_mem.app.threads} thr) | — | — |`,
    `| &nbsp;&nbsp;↳ Postgres processes | ${rest.end_mem.pg.pss_mb} MB PSS / ${rest.end_mem.pg.rss_mb} MB RSS (${rest.end_mem.pg.procs} procs) | — | — |`,
    `| **3a. Startup burst t=0..60s (idle)** | **${burst.pct_of_one_core}%** of 1 core (${burst.cpu_s_per_min} CPU-s/min; app ${burst.app_cpu_s_per_min}s, PG ${burst.pg_cpu_s_per_min}s) | — | — |`,
    `| **3b. At rest t=60..120s (nobody on it)** | **${rest.pct_of_one_core}%** of 1 core (${rest.cpu_s_per_min} CPU-s/min; app ${rest.app_cpu_s_per_min}s, PG ${rest.pg_cpu_s_per_min}s) | < 2.0% | ${pass(rest.pct_of_one_core < 2)} |`,
    `| &nbsp;&nbsp;↳ Rest PG / IO / NATS | PG: ${rest.pg?.xacts_per_min ?? '?'} xacts/m, ${rest.pg?.scans_per_min ?? '?'} scans/m, ${rest.pg?.tup_writes_per_min ?? '?'} writes/m (${rest.pg?.backends ?? '?'} conns) · IO: ${rest.write_mb_per_min} MB/m disk / ${rest.wchar_mb_per_min} MB/m wchar · NATS: ${rest.nats?.in_msgs_per_min ?? '?'}/${rest.nats?.out_msgs_per_min ?? '?'} msgs/m (${rest.nats?.consumers ?? '?'} cons) | — | — |`,
    `| **3c. 1 person trading (60s active)** | **${trading.pct_of_one_core}%** of 1 core (${trading.cpu_s_per_min} CPU-s/min; app ${trading.app_cpu_s_per_min}s, PG ${trading.pg_cpu_s_per_min}s) · PSS ${trading.end_mem.total.pss_mb} MB | < 20.0% | ${pass(trading.pct_of_one_core < 20)} |`,
    `| &nbsp;&nbsp;↳ Trading workload | HTTP ${trading.workload?.ok ?? 0} ok / ${trading.workload?.err ?? 0} err (p50 ${trading.workload?.p50_ms}ms, p95 ${trading.workload?.p95_ms}ms) · WS ${trading.workload?.ws_msgs ?? 0} msgs · Orders ${trading.workload?.orders_sent ?? 0} · PG ${trading.pg?.xacts_per_min ?? '?'} xacts/m | — | — |`,
    '',
    '### Top Processes at Rest (t = 60..120s) — by PSS',
    '',
    '| Process | Kind | Procs | Threads | PSS (MB) | RSS (MB) | CPU-s/min | % Core | wchar MB/min |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rest.top_by_pss.map(
      (p) =>
        `| \`${p.name}\` | ${p.kind} | ${p.count} | ${p.threads} | ${p.pss_mb} | ${p.rss_mb} | ${p.cpu_s_per_min} | ${p.pct_core}% | ${p.wchar_mb_per_min} |`,
    ),
    '',
    '### Top Processes During Startup Burst (t = 0..60s) — by CPU-s/min',
    '',
    '| Process | Kind | Procs | PSS (MB) | CPU-s/min | % Core | wchar MB/min |',
    '|---|---|---:|---:|---:|---:|---:|',
    ...burst.top_by_cpu.map(
      (p) => `| \`${p.name}\` | ${p.kind} | ${p.count} | ${p.pss_mb} | ${p.cpu_s_per_min} | ${p.pct_core}% | ${p.wchar_mb_per_min} |`,
    ),
    '',
    '### Top Processes at Rest (t = 60..120s) — by CPU-s/min',
    '',
    '| Process | Kind | Procs | PSS (MB) | CPU-s/min | % Core | wchar MB/min |',
    '|---|---|---:|---:|---:|---:|---:|',
    ...rest.top_by_cpu.map(
      (p) => `| \`${p.name}\` | ${p.kind} | ${p.count} | ${p.pss_mb} | ${p.cpu_s_per_min} | ${p.pct_core}% | ${p.wchar_mb_per_min} |`,
    ),
    '',
  ];
  return lines.join('\n');
}

async function main() {
  const stackScript = path.join(HERE, 'local-test-stack.mjs');
  const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();
  const profile = process.env.LOCAL_STACK_PROFILE || 'all';
  const outJson = process.env.RULER_OUT_JSON || path.join(os.tmpdir(), `ruler-${profile}.json`);
  const burstS = Number(process.env.RULER_BURST_SECONDS || 60);
  const restS = Number(process.env.RULER_REST_SECONDS || 60);
  const tradeS = Number(process.env.RULER_TRADE_SECONDS || 60);

  log(`Starting ruler: profile=${profile}, state=${STATE}, head=${origHead.slice(0, 9)}`);

  // Stop any existing stack in STATE, wipe TS/Customer dist & state for clean cold measurement
  try {
    spawnSync(process.execPath, [stackScript, 'stop'], { cwd: REPO, stdio: 'ignore' });
  } catch {}
  const rustCached = rustBinsPresent();
  cleanOutputsForCold();

  // 1. Cold build + start + sign-in
  log('Phase 1: Cold build...');
  const coldBuild = timedExec(process.execPath, [stackScript, 'build', '--no-admin'], { label: 'cold build' });
  log(`Cold build done in ${round(coldBuild.wall_s)}s wall / ${round(coldBuild.cpu_s)}s CPU`);

  log('Phase 1b: Cold start...');
  const coldStart = timedExec(process.execPath, [stackScript, 'start', '--no-admin'], { label: 'cold start' });
  for (const line of coldStart.stdout.split('\n')) if (line.includes('[xray-')) log(`COLD ${line.trim()}`);
  const user = await signUpAndSignIn();
  const afterCold = snapshotProcesses();
  const cold = {
    build_wall_s: round(coldBuild.wall_s, 2),
    build_cpu_s: round(coldBuild.cpu_s, 2),
    start_wall_s: round(coldStart.wall_s, 2),
    start_cpu_s: round(coldStart.cpu_s + afterCold.total.cpu_s, 2),
    signin_wall_s: round(user.wall_s, 2),
    total_wall_s: round(coldBuild.wall_s + coldStart.wall_s + user.wall_s, 2),
    total_cpu_s: round(coldBuild.cpu_s + coldStart.cpu_s + afterCold.total.cpu_s, 2),
    mem_at_ready: { app: afterCold.app, pg: afterCold.pg, total: afterCold.total },
  };
  log(`Cold total: ${cold.total_wall_s}s wall / ${cold.total_cpu_s}s CPU; PSS=${afterCold.total.pss_mb} MB`);

  // 2. Startup burst window (t=0..60s)
  const burst = await measureWindow(`Phase 2 (startup burst 0..${burstS}s)`, burstS);
  log(`Burst: ${burst.pct_of_one_core}% core (${burst.cpu_s_per_min} CPU-s/m), PSS=${burst.end_mem.total.pss_mb} MB`);

  // 3. Steady rest window (t=60..120s)
  const rest = await measureWindow(`Phase 3 (steady rest ${burstS}..${burstS + restS}s)`, restS);
  log(
    `Rest: ${rest.pct_of_one_core}% core (${rest.cpu_s_per_min} CPU-s/m), PSS=${rest.end_mem.total.pss_mb} MB, procs=${rest.end_mem.total.procs}`,
  );

  // 3b. Post-rest diagnostic trace (does NOT affect rest window measurement)
  try {
    const queryTables = () => {
      const secrets = readJson(path.join(STATE, 'secrets.json'));
      const sql = `SELECT json_object_agg(schemaname || '.' || relname, json_build_object('scans', seq_scan + idx_scan, 'writes', n_tup_ins + n_tup_upd + n_tup_del))::text FROM pg_stat_all_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') AND (seq_scan + idx_scan + n_tup_ins + n_tup_upd + n_tup_del) > 0;`;
      const r = spawnSync(`${PG_BIN}/psql`, ['-X', '-At', '-c', sql], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PGHOST: HOST,
          PGPORT: String(STACK_PORTS.postgres),
          PGUSER: DB_ADMIN,
          PGPASSWORD: secrets.pgAdmin,
          PGDATABASE: DB_NAME,
        },
      });
      return r.status === 0 ? JSON.parse(r.stdout.trim() || '{}') : {};
    };
    const t0 = queryTables();
    const profRes = await hostRequest(hostSocketPath(STATE), 'POST', '/cpu-profile', { ms: 15_000 }, 30_000);
    const t1 = queryTables();
    const tableDelta = [];
    for (const [k, v1] of Object.entries(t1)) {
      const v0 = t0[k] ?? { scans: 0, writes: 0 };
      const ds = (v1.scans ?? 0) - (v0.scans ?? 0);
      const dw = (v1.writes ?? 0) - (v0.writes ?? 0);
      if (ds > 0 || dw > 0) tableDelta.push({ table: k, scans_15s: ds, writes_15s: dw });
    }
    tableDelta.sort((a, b) => b.scans_15s + b.writes_15s - (a.scans_15s + a.writes_15s));
    rest.diag = {
      host_memory: profRes.body?.memory ?? null,
      unit_mem: (await hostRequest(hostSocketPath(STATE), 'GET', '/health', null, 5_000)).body?.unitMem ?? [],
      top_js_15s: profRes.body?.top ?? [],
      top_pg_tables_15s: tableDelta.slice(0, 20),
    };
    log(`XRAY unit_mem: ${JSON.stringify(rest.diag.unit_mem)}`);
    log(`XRAY top_js_15s: ${JSON.stringify(rest.diag.top_js_15s.slice(0, 8))}`);
    log(`XRAY top_pg_15s: ${JSON.stringify(rest.diag.top_pg_tables_15s.slice(0, 10))}`);
  } catch (err) {
    rest.diag_err = String(err?.message ?? err);
  }

  // 4. One person trading (60s)
  const trading = await measureWindow(`Phase 4 (1 person trading ${tradeS}s)`, tradeS, (sec) => runTradingWorkload(user, sec));
  log(`Trading: ${trading.pct_of_one_core}% core (${trading.cpu_s_per_min} CPU-s/m), PSS=${trading.end_mem.total.pss_mb} MB`);

  // 5. Warm stop + start (nothing changed)
  log('Phase 5: Warm stop + start...');
  timedExec(process.execPath, [stackScript, 'stop'], { label: 'warm stop' });
  const warmStart = timedExec(process.execPath, [stackScript, 'start', '--no-admin'], { label: 'warm start' });
  for (const line of warmStart.stdout.split('\n')) if (line.includes('[xray-')) log(`WARM ${line.trim()}`);
  const warmSignIn = await verifySignIn(user);
  const afterWarm = snapshotProcesses();
  const warm_restart = {
    start_wall_s: round(warmStart.wall_s, 2),
    signin_wall_s: round(warmSignIn.wall_s, 2),
    total_wall_s: round(warmStart.wall_s + warmSignIn.wall_s, 2),
    total_cpu_s: round(warmStart.cpu_s + afterWarm.total.cpu_s, 2),
  };
  log(`Warm restart: ${warm_restart.total_wall_s}s wall / ${warm_restart.total_cpu_s}s CPU`);

  // 6a. Incremental small backend commit -> start
  let inc_backend_start;
  let inc_backend_switch;
  let inc_frontend_start;
  try {
    log('Phase 6a: Incremental small backend commit (start)...');
    makeTempCommit('services/svc-edge/src/index.ts', 'edge-start');
    const cpuBefore = snapshotProcesses().total.cpu_s;
    const tStart = timedExec(process.execPath, [stackScript, 'start', '--no-admin'], { label: 'inc backend start' });
    const sCheck = await verifySignIn(user);
    const cpuAfter = snapshotProcesses().total.cpu_s;
    inc_backend_start = {
      start_wall_s: round(tStart.wall_s, 2),
      signin_wall_s: round(sCheck.wall_s, 2),
      total_wall_s: round(tStart.wall_s + sCheck.wall_s, 2),
      total_cpu_s: round(tStart.cpu_s + Math.max(0, cpuAfter - cpuBefore), 2),
    };
    log(`Inc backend (start): ${inc_backend_start.total_wall_s}s wall / ${inc_backend_start.total_cpu_s}s CPU`);

    // 6b. Incremental small backend commit -> build --beside + switch
    log('Phase 6b: Incremental small backend commit (build --beside + switch)...');
    makeTempCommit('services/svc-edge/src/index.ts', 'edge-switch');
    const pauseFile = path.join(STATE, 'ruler-pause');
    fs.rmSync(pauseFile, { force: true });
    const cpuSw0 = snapshotProcesses().total.cpu_s;
    const tBeside = timedExec(process.execPath, [stackScript, 'build', '--beside', '--no-admin'], { label: 'inc backend beside' });
    const tSwitch = timedExec(process.execPath, [stackScript, 'switch', '--pause', pauseFile], { label: 'inc backend switch' });
    fs.rmSync(pauseFile, { force: true });
    const sCheck2 = await verifySignIn(user);
    const cpuSw1 = snapshotProcesses().total.cpu_s;
    inc_backend_switch = {
      build_wall_s: round(tBeside.wall_s, 2),
      switch_wall_s: round(tSwitch.wall_s, 2),
      signin_wall_s: round(sCheck2.wall_s, 2),
      total_wall_s: round(tBeside.wall_s + tSwitch.wall_s + sCheck2.wall_s, 2),
      total_cpu_s: round(tBeside.cpu_s + tSwitch.cpu_s + Math.max(0, cpuSw1 - cpuSw0), 2),
    };
    log(`Inc backend (switch): ${inc_backend_switch.total_wall_s}s wall / ${inc_backend_switch.total_cpu_s}s CPU`);

    // 7. Incremental small frontend commit -> start (chained on top of Phase 6b so ONLY the frontend file changed)
    log('Phase 7: Incremental small frontend commit (start)...');
    makeTempCommit('apps/customer/src/app/location.ts', 'frontend-start');
    const cpuFe0 = snapshotProcesses().total.cpu_s;
    const tFe = timedExec(process.execPath, [stackScript, 'start', '--no-admin'], { label: 'inc frontend start' });
    for (const line of tFe.stdout.split('\n')) if (line.includes('[xray-') || line.includes('[vite-xray]')) log(`INC_FE ${line.trim()}`);
    const sCheck3 = await verifySignIn(user);
    const cpuFe1 = snapshotProcesses().total.cpu_s;
    inc_frontend_start = {
      start_wall_s: round(tFe.wall_s, 2),
      signin_wall_s: round(sCheck3.wall_s, 2),
      total_wall_s: round(tFe.wall_s + sCheck3.wall_s, 2),
      total_cpu_s: round(tFe.cpu_s + Math.max(0, cpuFe1 - cpuFe0), 2),
    };
    log(`Inc frontend (start): ${inc_frontend_start.total_wall_s}s wall / ${inc_frontend_start.total_cpu_s}s CPU`);
  } finally {
    resetGitTo(origHead);
    try {
      spawnSync(process.execPath, [stackScript, 'stop'], { cwd: REPO, stdio: 'ignore' });
    } catch {}
  }

  const report = {
    meta: {
      sha: origHead,
      profile,
      rust_bins_cached: rustCached,
      cpus: os.availableParallelism(),
      mem_gb: round(os.totalmem() / 1024 ** 3, 1),
      at: new Date().toISOString(),
    },
    cold,
    burst,
    rest,
    trading,
    warm_restart,
    inc_backend_start,
    inc_backend_switch,
    inc_frontend_start,
  };

  fs.mkdirSync(path.dirname(outJson), { recursive: true });
  fs.writeFileSync(outJson, `${JSON.stringify(report, null, 2)}\n`);
  const md = formatMarkdown(report);
  process.stdout.write(`\n${md}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
  }
}

await main();
