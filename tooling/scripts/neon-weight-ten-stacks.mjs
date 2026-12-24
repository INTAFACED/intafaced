#!/usr/bin/env node
/**
 * 10-stacks side-by-side proof for Target #4.
 * Lives ONLY on `neon/weight-ruler*` — never merged to `main`.
 *
 * Starts Stack #1 (slot 3, acting as Beta), measures its solo HTTP latency and memory/CPU,
 * then starts 9 additional whole stacks on slots 0, 1, 4, 5, 6, 7, 8, 9, 10 (each with its
 * own Postgres, NATS, Anvil, Rust services, single-isolate Node host, and state dir),
 * verifies independent user registration + sign-in + strict DB isolation across all 10,
 * measures combined memory/CPU of all 10 stacks, and re-measures Beta (slot 3) latency
 * with all 10 stacks live!
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { LOCAL_TEST_DEVICE_KEY, slotPorts, stackRecords } from './local-test-facts.mjs';
import { localPgBin } from './local-test-state.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const STACK_SCRIPT = path.join(HERE, 'local-test-stack.mjs');
const PG_BIN = localPgBin();
const HOST = '127.0.0.1';
const DB_NAME = 'intafaced_local_test';
const DB_ADMIN = 'local_test_admin';

const BETA_SLOT = 3;
const NEIGHBOR_SLOTS = [0, 1, 4, 5, 6, 7, 8, 9, 10];
const ALL_SLOTS = [BETA_SLOT, ...NEIGHBOR_SLOTS];

const BASE_ROOT = path.resolve(process.env.TEN_STACKS_ROOT || path.join(os.tmpdir(), `neon-ten-stacks-${process.pid}`));
const stateDirFor = (slot) => path.join(BASE_ROOT, `stack-${slot}`);

const CLK_TCK = (() => {
  try {
    const n = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim());
    return Number.isFinite(n) && n > 0 ? n : 100;
  } catch {
    return 100;
  }
})();

const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : 0);
const log = (msg) => process.stdout.write(`[10-stacks ${new Date().toISOString().slice(11, 19)}] ${msg}\n`);
const readText = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return null;
  }
};
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};

function stackEnvFor(slot) {
  return {
    ...process.env,
    LOCAL_STACK_SLOT: String(slot),
    LOCAL_STACK_STATE: stateDirFor(slot),
    LOCAL_STACK_PROFILE: 'launch-desk',
    LOCAL_STACK_USER_VENUE: 'on',
    LOCAL_STACK_TEST_MARKETS: 'off',
    LOCAL_STACK_HOSTS: 'off',
    INTAFACED_BETA_VOLT_ONLY: '1',
    CI: 'true',
  };
}

function runStackAsync(slot, args) {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [STACK_SCRIPT, ...args], {
      cwd: REPO,
      env: stackEnvFor(slot),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      const wallS = round((performance.now() - t0) / 1000, 2);
      if (code !== 0) {
        reject(new Error(`slot ${slot} (${args.join(' ')}) exited ${code} after ${wallS}s:\n${out.slice(-1500)}\n${err.slice(-1500)}`));
      } else {
        resolve({ slot, wallS, out });
      }
    });
  });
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

function readSignupCode(stateDir, email) {
  const text = readText(path.join(stateDir, 'email-outbox.log'));
  if (!text) return null;
  const line = text
    .split('\n')
    .filter((l) => l.includes('purpose=signup-code ') && l.includes(` email=${email} `))
    .at(-1);
  return line ? (/\bcode=(\d{6})\b/.exec(line)?.[1] ?? null) : null;
}

async function signUpAndSignIn(slot) {
  const origin = `http://${HOST}:${slotPorts(slot).stack.customer}`;
  const stateDir = stateDirFor(slot);
  const handle = `stack${slot}u${crypto.randomBytes(2).toString('hex')}`;
  const email = `${handle}@local-test.invalid`;
  const password = `TEST-${crypto.randomBytes(9).toString('base64url')}-9a`;
  const authHeaders = {
    'content-type': 'application/json',
    origin,
    cookie: `ifc_dk=${LOCAL_TEST_DEVICE_KEY}`,
  };
  const page = await fetch(`${origin}/`, { headers: { connection: 'close' } });
  await page.text();
  if (page.status !== 200) throw new Error(`slot ${slot}: / returned ${page.status}`);

  const reqCode = await fetchJson(`${origin}/api/identity/trpc/auth.loginCodeRequest`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ identifier: email }),
  });
  if (reqCode.status !== 200) throw new Error(`slot ${slot}: loginCodeRequest ${reqCode.status}`);
  const flowId = reqCode.body?.result?.data?.flowId;

  let code = null;
  for (let i = 0; i < 80; i++) {
    code = readSignupCode(stateDir, email);
    if (code) break;
    await delay(100);
  }
  if (!code) throw new Error(`slot ${slot}: signup code never arrived for ${email}`);

  const withCode = await fetchJson(`${origin}/api/identity/trpc/auth.loginWithCode`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ flowId, code }),
  });
  if (withCode.status !== 200 || withCode.body?.result?.data?.next !== 'about_you') {
    throw new Error(`slot ${slot}: loginWithCode ${withCode.status}`);
  }
  const opened = withCode.body.result.data;

  const finished = await fetchJson(`${origin}/api/identity/trpc/auth.signUpFinish`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      flowId: opened.flowId,
      ticket: opened.ticket,
      email,
      legalName: `TEST Stack ${slot}`,
      handle,
      password,
      country: 'DE',
      usPerson: false,
      dateOfBirth: '1990-05-01',
      accountType: 'individual',
    }),
  });
  if (finished.status !== 200) throw new Error(`slot ${slot}: signUpFinish ${finished.status}`);

  const login = await fetchJson(`${origin}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ deviceKey: LOCAL_TEST_DEVICE_KEY, identifier: email, password }),
  });
  const token = login.body?.result?.data?.accessToken;
  if (login.status !== 200 || !token) throw new Error(`slot ${slot}: auth.login ${login.status}`);
  return { slot, origin, email, token };
}

function queryUsersInPg(slot) {
  const stateDir = stateDirFor(slot);
  const secrets = readJson(path.join(stateDir, 'secrets.json'));
  const port = slotPorts(slot).stack.postgres;
  const r = spawnSync(`${PG_BIN}/psql`, ['-X', '-At', '-c', 'SELECT email FROM identity.users'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PGHOST: HOST,
      PGPORT: String(port),
      PGUSER: DB_ADMIN,
      PGPASSWORD: secrets.pgAdmin,
      PGDATABASE: DB_NAME,
    },
  });
  if (r.status !== 0) throw new Error(`slot ${slot}: psql failed: ${r.stderr}`);
  return new Set(
    r.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

async function benchBeta(session, rounds = 15) {
  const headers = { authorization: `Bearer ${session.token}` };
  const latencies = [];
  let ok = 0;
  let err = 0;
  const hit = async (route) => {
    const t0 = performance.now();
    try {
      const res = await fetch(`${session.origin}${route}`, { headers: { ...headers, connection: 'close' } });
      await res.arrayBuffer();
      latencies.push(performance.now() - t0);
      if (res.status >= 200 && res.status < 400) ok += 1;
      else err += 1;
    } catch {
      err += 1;
    }
  };
  for (let i = 0; i < rounds; i++) {
    await Promise.all([
      hit('/api/v1/venue/markets'),
      hit('/api/v1/venue/tickers'),
      hit('/api/v1/venue/status'),
      hit('/api/v1/account/balance'),
    ]);
    await delay(100);
  }
  latencies.sort((a, b) => a - b);
  const pct = (p) => (latencies.length ? round(latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))], 1) : 0);
  return { ok, err, requests: latencies.length, p50_ms: pct(0.5), p95_ms: pct(0.95), max_ms: pct(1) };
}

function readAllProcStats() {
  const stats = new Map();
  const children = new Map();
  for (const ent of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(ent)) continue;
    const pid = Number(ent);
    const raw = readText(`/proc/${pid}/stat`);
    if (!raw) continue;
    const rp = raw.lastIndexOf(')');
    if (rp < 0) continue;
    const f = raw.slice(rp + 2).split(' ');
    const ppid = Number(f[1]);
    stats.set(pid, {
      pid,
      ppid,
      cpu_s: (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / CLK_TCK,
    });
    const list = children.get(ppid) ?? [];
    list.push(pid);
    children.set(ppid, list);
  }
  return { stats, children };
}

function readProcPssKb(pid) {
  const raw = readText(`/proc/${pid}/smaps_rollup`);
  if (!raw) return { pss_kb: 0, rss_kb: 0 };
  const pss = /^Pss:\s+(\d+)\s+kB/m.exec(raw);
  const rss = /^Rss:\s+(\d+)\s+kB/m.exec(raw);
  return { pss_kb: pss ? Number(pss[1]) : 0, rss_kb: rss ? Number(rss[1]) : 0 };
}

function snapshotSlots(slots) {
  const { stats, children } = readAllProcStats();
  const descendants = (root) => {
    const out = [];
    const stack = [root];
    while (stack.length) {
      const p = stack.pop();
      if (!stats.has(p)) continue;
      out.push(p);
      for (const c of children.get(p) ?? []) stack.push(c);
    }
    return out;
  };
  const perSlot = [];
  const globalSeen = new Set();
  let totalPssKb = 0;
  let totalRssKb = 0;
  let totalCpuS = 0;
  let totalProcs = 0;
  for (const slot of slots) {
    const stateDir = stateDirFor(slot);
    const seen = new Set();
    const pgPid = Number(readText(path.join(stateDir, 'data', 'postgres', 'postmaster.pid'))?.split('\n')[0]);
    if (Number.isInteger(pgPid) && pgPid > 0) {
      for (const p of descendants(pgPid)) seen.add(p);
    }
    for (const rec of Object.values(stackRecords(stateDir))) {
      if (Number.isInteger(rec?.pid) && rec.pid > 0) {
        for (const p of descendants(rec.pid)) seen.add(p);
      }
    }
    let pssKb = 0;
    let rssKb = 0;
    let cpuS = 0;
    for (const p of seen) {
      const mem = readProcPssKb(p);
      const st = stats.get(p);
      pssKb += mem.pss_kb;
      rssKb += mem.rss_kb;
      cpuS += st?.cpu_s ?? 0;
      if (!globalSeen.has(p)) {
        globalSeen.add(p);
        totalPssKb += mem.pss_kb;
        totalRssKb += mem.rss_kb;
        totalCpuS += st?.cpu_s ?? 0;
        totalProcs += 1;
      }
    }
    perSlot.push({
      slot,
      procs: seen.size,
      pss_mb: round(pssKb / 1024, 1),
      rss_mb: round(rssKb / 1024, 1),
      cpu_s: round(cpuS, 3),
    });
  }
  return {
    at: Date.now(),
    total_procs: totalProcs,
    total_pss_mb: round(totalPssKb / 1024, 1),
    total_rss_mb: round(totalRssKb / 1024, 1),
    total_cpu_s: round(totalCpuS, 3),
    per_slot: perSlot,
  };
}

function memInfoMb() {
  const txt = readText('/proc/meminfo') ?? '';
  const val = (k) => {
    const m = new RegExp(`^${k}:\\s+(\\d+)\\s+kB`, 'm').exec(txt);
    return m ? round(Number(m[1]) / 1024, 1) : 0;
  };
  return { total_mb: val('MemTotal'), avail_mb: val('MemAvailable') };
}

async function main() {
  fs.mkdirSync(BASE_ROOT, { recursive: true });
  const startedSlots = [];
  try {
    log(`Building once using slot ${BETA_SLOT} (${os.cpus().length} CPUs, ${round(os.totalmem() / 1024 ** 3, 1)} GB RAM)...`);
    const buildRes = await runStackAsync(BETA_SLOT, ['build', '--no-admin']);
    log(`Build finished in ${buildRes.wallS}s`);

    log(`Starting Beta stack (slot ${BETA_SLOT})...`);
    const betaStart = await runStackAsync(BETA_SLOT, ['start', '--no-admin']);
    startedSlots.push(BETA_SLOT);
    log(`Beta (slot ${BETA_SLOT}) ready in ${betaStart.wallS}s`);

    const betaSession = await signUpAndSignIn(BETA_SLOT);
    log(`Beta signed in as ${betaSession.email}`);

    // Warm up Beta and measure solo baseline
    await benchBeta(betaSession, 3);
    const betaSoloBench = await benchBeta(betaSession, 15);
    const soloSnap0 = snapshotSlots([BETA_SLOT]);
    await delay(15_000);
    const soloSnap1 = snapshotSlots([BETA_SLOT]);
    const soloElapsed = (soloSnap1.at - soloSnap0.at) / 1000;
    const betaSoloCpuPct = round(((soloSnap1.total_cpu_s - soloSnap0.total_cpu_s) / soloElapsed) * 100, 2);
    log(
      `Beta solo: p50=${betaSoloBench.p50_ms}ms p95=${betaSoloBench.p95_ms}ms (${betaSoloBench.ok}/${betaSoloBench.requests} ok) | PSS=${soloSnap1.total_pss_mb}MB | CPU=${betaSoloCpuPct}%`,
    );

    // Copy build stamp + chain seed cache so neighbor stacks don't rebuild or redeploy contracts
    const betaStamp = path.join(stateDirFor(BETA_SLOT), 'build-stamp.json');
    const betaChainCache = path.join(stateDirFor(BETA_SLOT), 'chain-seed-cache.json');
    for (const slot of NEIGHBOR_SLOTS) {
      const dir = stateDirFor(slot);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (fs.existsSync(betaStamp)) fs.copyFileSync(betaStamp, path.join(dir, 'build-stamp.json'));
      if (fs.existsSync(betaChainCache)) fs.copyFileSync(betaChainCache, path.join(dir, 'chain-seed-cache.json'));
    }

    // Start 9 neighbor stacks in 3 waves of 3
    const startTimes = [{ slot: BETA_SLOT, wall_s: betaStart.wallS }];
    const waves = [
      [0, 1, 4],
      [5, 6, 7],
      [8, 9, 10],
    ];
    for (const wave of waves) {
      log(`Starting neighbor wave [${wave.join(', ')}]...`);
      const results = await Promise.all(wave.map((slot) => runStackAsync(slot, ['start', '--no-admin'])));
      for (const r of results) {
        startedSlots.push(r.slot);
        startTimes.push({ slot: r.slot, wall_s: r.wallS });
        log(`  slot ${r.slot} ready in ${r.wallS}s (MemAvailable=${memInfoMb().avail_mb} MB)`);
      }
    }

    // Register & sign in a unique account on all 9 neighbor stacks
    log('Signing up + signing in unique user on all 9 neighbor stacks...');
    const neighborSessions = [];
    for (const slot of NEIGHBOR_SLOTS) {
      const s = await signUpAndSignIn(slot);
      neighborSessions.push(s);
    }
    const allSessions = [betaSession, ...neighborSessions];
    const allEmails = new Set(allSessions.map((s) => s.email));

    // Verify strict DB isolation across all 10 Postgres instances
    let isolationOk = true;
    const isolationDetails = [];
    for (const s of allSessions) {
      const dbUsers = queryUsersInPg(s.slot);
      const hasOwn = dbUsers.has(s.email);
      const leaked = [...allEmails].filter((e) => e !== s.email && dbUsers.has(e));
      if (!hasOwn || leaked.length > 0) isolationOk = false;
      isolationDetails.push({ slot: s.slot, email: s.email, has_own: hasOwn, leaked_others: leaked.length });
    }
    log(`Data isolation across 10 Postgres clusters: ${isolationOk ? 'PASS (10/10 isolated)' : 'FAIL'}`);

    // Let idle stacks settle 30s, then measure 30s combined rest window + Beta latency under 10 stacks
    log('Settling 30s with all 10 stacks live...');
    await delay(30_000);
    const tenSnap0 = snapshotSlots(ALL_SLOTS);
    await delay(30_000);
    const tenSnap1 = snapshotSlots(ALL_SLOTS);
    const tenElapsed = (tenSnap1.at - tenSnap0.at) / 1000;
    const tenCpuPct = round(((tenSnap1.total_cpu_s - tenSnap0.total_cpu_s) / tenElapsed) * 100, 2);

    // Measure Beta latency while all 10 stacks are live (and neighbors are also lightly active)
    const neighborKeepBusy = Promise.all(
      neighborSessions.map((s) => fetchJson(`${s.origin}/api/v1/venue/markets`, { headers: { authorization: `Bearer ${s.token}` } })),
    );
    const betaUnder10Bench = await benchBeta(betaSession, 15);
    await neighborKeepBusy;

    const mem = memInfoMb();
    const report = {
      meta: {
        at: new Date().toISOString(),
        cpus: os.cpus().length,
        mem_total_mb: mem.total_mb,
        mem_avail_with_10_mb: mem.avail_mb,
        stacks: ALL_SLOTS.length,
        slots: ALL_SLOTS,
      },
      build_wall_s: buildRes.wallS,
      start_times: startTimes,
      isolation_ok: isolationOk,
      isolation_details: isolationDetails,
      beta_solo: {
        ...betaSoloBench,
        pss_mb: soloSnap1.total_pss_mb,
        cpu_pct_of_one_core: betaSoloCpuPct,
      },
      ten_stacks_live: {
        total_procs: tenSnap1.total_procs,
        total_pss_mb: tenSnap1.total_pss_mb,
        total_rss_mb: tenSnap1.total_rss_mb,
        avg_pss_per_stack_mb: round(tenSnap1.total_pss_mb / ALL_SLOTS.length, 1),
        total_cpu_pct_of_one_core: tenCpuPct,
        avg_cpu_pct_per_stack: round(tenCpuPct / ALL_SLOTS.length, 2),
        beta_latency: betaUnder10Bench,
        per_slot: tenSnap1.per_slot,
      },
    };

    const md = [
      `## Target #4 Proof — 10 Whole Stacks Side by Side (${report.meta.cpus} CPUs, ${round(mem.total_mb / 1024, 1)} GB RAM)`,
      '',
      '| Metric | Measured |',
      '|---|---:|',
      `| **Stacks running simultaneously** | **${ALL_SLOTS.length} / 10** (slots ${ALL_SLOTS.join(', ')}) |`,
      `| **Sign-ins & Postgres DB isolation** | **${isolationOk ? '10/10 PASS (0 cross-stack rows)' : 'FAIL'}** |`,
      `| **Combined memory (all 10 stacks, Postgres incl.)** | **${report.ten_stacks_live.total_pss_mb} MB PSS** (${report.ten_stacks_live.avg_pss_per_stack_mb} MB/stack avg; ${mem.avail_mb} MB RAM still free) |`,
      `| **Combined processes (all 10 stacks)** | ${report.ten_stacks_live.total_procs} procs |`,
      `| **Combined rest CPU (all 10 stacks)** | **${tenCpuPct}% of 1 core** (${report.ten_stacks_live.avg_cpu_pct_per_stack}% per stack avg) |`,
      `| **Beta (slot 3) latency SOLO** | p50 **${betaSoloBench.p50_ms} ms**, p95 **${betaSoloBench.p95_ms} ms** (${betaSoloBench.ok}/${betaSoloBench.requests} ok) |`,
      `| **Beta (slot 3) latency WITH 9 NEIGHBORS LIVE** | p50 **${betaUnder10Bench.p50_ms} ms**, p95 **${betaUnder10Bench.p95_ms} ms** (${betaUnder10Bench.ok}/${betaUnder10Bench.requests} ok) |`,
      '',
      '### Per-Stack Breakdown',
      '',
      '| Slot | Role | Start (s) | Procs | PSS (MB) | RSS (MB) |',
      '|---:|---|---:|---:|---:|---:|',
      ...ALL_SLOTS.map((slot) => {
        const st = startTimes.find((x) => x.slot === slot);
        const snap = tenSnap1.per_slot.find((x) => x.slot === slot);
        return `| ${slot} | ${slot === BETA_SLOT ? 'Beta' : 'Shared'} | ${st?.wall_s ?? '?'} | ${snap?.procs ?? '?'} | ${snap?.pss_mb ?? '?'} | ${snap?.rss_mb ?? '?'} |`;
      }),
      '',
    ].join('\n');

    process.stdout.write(`\n${md}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
    if (process.env.TEN_STACKS_OUT_JSON) {
      fs.mkdirSync(path.dirname(process.env.TEN_STACKS_OUT_JSON), { recursive: true });
      fs.writeFileSync(process.env.TEN_STACKS_OUT_JSON, `${JSON.stringify(report, null, 2)}\n`);
    }
    if (!isolationOk || betaUnder10Bench.err > 0) process.exitCode = 1;
  } finally {
    log(`Stopping ${startedSlots.length} stack(s)...`);
    await Promise.allSettled(startedSlots.map((slot) => runStackAsync(slot, ['stop'])));
    fs.rmSync(BASE_ROOT, { recursive: true, force: true });
  }
}

await main();
