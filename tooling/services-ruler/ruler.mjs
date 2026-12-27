#!/usr/bin/env node
/**
 * What the services behind the app cost, on GitHub's machine, with TEST funds only. It lives on its own branch, is no check of any
 * pull request and holds no secret.
 *
 *   ruler.mjs patch            lets this checkout's throwaway Postgres count statements
 *   ruler.mjs run <out dir>    every service alone, then the whole set the way it is served
 *
 * A number is worth something only beside another one taken the same way on the same machine: `calibration` says how fast this one is.
 */
import { spawn, spawnSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { topOf } from './profile.mjs';
import { heardMb } from './trials.mjs';

const REPO = process.cwd();
const STATE = process.env.LOCAL_STACK_STATE;
const STACK = 'tooling/scripts/local-test-stack.mjs';
const PER_QUESTION = Number(process.env.RULER_REPEAT || 30);
const STARTS = Number(process.env.RULER_STARTS || 5);
const app = (file) => import(pathToFileURL(path.resolve(REPO, file)).href);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const round = (n, d = 2) => (Number.isFinite(n) ? Number(n.toFixed(d)) : null);
const say = (...all) => console.log(...all);

if (process.argv[2] === 'patch') {
  const file = 'tooling/scripts/local-test-db-state.mjs';
  const was = fs.readFileSync(file, 'utf8');
  const now = was.replace(
    "'-c shared_buffers=8MB",
    "'-c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=all -c shared_buffers=8MB",
  );
  if (now === was) throw new Error('the throwaway Postgres settings changed shape');
  fs.writeFileSync(file, now);
  process.exit(0);
}

const OUT = path.resolve(process.argv[3] ?? 'ruler-out');
fs.mkdirSync(path.join(OUT, 'profiles'), { recursive: true });
const { STACK_PORTS: PORTS, stackRecordsFile } = await app('tooling/scripts/local-test-facts.mjs');
const { localPgBin } = await app('tooling/scripts/local-test-state.mjs');
const kit = await app('tooling/walk/kit.mjs');
const result = { version: process.env.RULER_REF, machine: { cpu: os.cpus()[0].model, cores: os.cpus().length } };

// --- the machine -----------------------------------------------------------------------------------------------------------------
/** One core's time for a fixed piece of work, so that two machines can be compared at all. */
function calibration() {
  const once = () => {
    const from = process.cpuUsage();
    let seed = Buffer.alloc(4096, 7);
    let text = '';
    for (let i = 0; i < 6000; i++) {
      seed = Buffer.concat([createHash('sha256').update(seed).digest(), seed.subarray(32)]);
      text = JSON.stringify(JSON.parse(JSON.stringify({ i, a: [1, 2, 3], s: seed.toString('hex', 0, 512) })));
    }
    const { user, system } = process.cpuUsage(from);
    return text.length && (user + system) / 1000;
  };
  return round(Math.min(...Array.from({ length: 7 }, once)), 1);
}

const children = (pid) => {
  try {
    return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
};
const familyOf = (pid) => [pid, ...children(pid).flatMap(familyOf)];
/** Processor milliseconds of a process and everything it started, the ones that ended included. */
function cpuMs(pid) {
  let ms = 0;
  for (const one of familyOf(pid)) {
    try {
      const f = fs.readFileSync(`/proc/${one}/stat`, 'utf8').replace(/^.*\) /, '').split(' ');
      ms += (Number(f[13]) + Number(f[14])) * 10; // what has ended below it
      for (const task of fs.readdirSync(`/proc/${one}/task`))
        ms += Number(fs.readFileSync(`/proc/${one}/task/${task}/schedstat`, 'utf8').split(' ')[0]) / 1e6;
    } catch {}
  }
  return ms;
}
function memoryMb(pid) {
  let [pss, own] = [0, 0];
  for (const one of familyOf(pid)) {
    const r = spawnSync('sudo', ['cat', `/proc/${one}/smaps_rollup`], { encoding: 'utf8' });
    pss += Number(/^Pss:\s+(\d+)/m.exec(r.stdout)?.[1] ?? 0);
    own += Number(/^Private_Dirty:\s+(\d+)/m.exec(r.stdout)?.[1] ?? 0);
  }
  return { pssMb: round(pss / 1024, 1), ownMb: round(own / 1024, 1) };
}

// --- the stack -------------------------------------------------------------------------------------------------------------------
/** Which of the set's ports have somebody listening. */
const listening = () => {
  const open = new Set();
  for (const l of fs.readFileSync('/proc/net/tcp', 'utf8').split('\n').slice(1)) {
    const f = l.trim().split(/\s+/);
    if (f[3] === '0A') open.add(parseInt(f[1].split(':')[1], 16));
  }
  return open;
};
async function stack(args, env = {}, timeline = null) {
  const from = Date.now();
  const watch =
    timeline &&
    setInterval(() => {
      const open = listening();
      for (const [name, port] of Object.entries(PORTS)) if (open.has(port) && !timeline[name]) timeline[name] = Date.now() - from;
    }, 10);
  const child = spawn(process.execPath, [STACK, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said += timeline ? `[${Date.now() - from}] ${d}` : d));
  const code = await new Promise((end) => child.on('close', end));
  if (watch) clearInterval(watch);
  if (code !== 0) throw new Error(`stack ${args.join(' ')} ended with ${code}\n${said.slice(-3000)}`);
  return { ms: Date.now() - from, said };
}
const pgPid = () => Number(fs.readFileSync(path.join(STATE, 'data', 'postgres', 'postmaster.pid'), 'utf8').split('\n')[0]);
/** name -> process id, one entry for each process: several services can share one. */
function running() {
  const byPid = new Map([[pgPid(), ['postgres']]]);
  for (const [name, rec] of Object.entries(readJson(stackRecordsFile(STATE))))
    if (rec?.pid && fs.existsSync(`/proc/${rec.pid}`)) byPid.set(rec.pid, [...(byPid.get(rec.pid) ?? []), name]);
  return new Map([...byPid].map(([pid, names]) => [names.length > 2 ? 'shared host' : names.join('+'), pid]));
}
const cpuNow = (procs) => new Map([...procs].map(([name, pid]) => [name, cpuMs(pid)]));
const spent = (procs, before) => Object.fromEntries([...procs].map(([name, pid]) => [name, round(cpuMs(pid) - before.get(name), 1)]));
const sum = (o) => round(Object.values(o).reduce((a, b) => a + b, 0), 1);

function sql(text) {
  const secrets = readJson(path.join(STATE, 'secrets.json'));
  const r = spawnSync(
    path.join(localPgBin(), 'psql'),
    ['-h', '127.0.0.1', '-p', String(PORTS.postgres), '-U', 'local_test_admin', '-d', 'intafaced_local_test', '-tA', '-F', '\t', '-c', text],
    { encoding: 'utf8', env: { PATH: process.env.PATH, PGPASSWORD: secrets.pgAdmin } },
  );
  if (r.status !== 0) throw new Error(`psql: ${r.stderr.slice(0, 400)}`);
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => l.split('\t'));
}
const TALK = `s.query ~* '^\\s*(begin|commit|rollback|set|savepoint|release|discard|deallocate|show)'`;
/** Statements by service since the last reset. `talk` is begin, commit and the like: no work, still a round trip. */
function statements() {
  const rows = sql(
    `select r.rolname, coalesce(sum(calls) filter (where not (${TALK})),0), coalesce(sum(calls) filter (where ${TALK}),0), round(sum(total_exec_time)::numeric,2) from pg_stat_statements s join pg_roles r on r.oid=s.userid where r.rolname like 'svc_%' group by 1`,
  );
  return Object.fromEntries(rows.map(([who, work, talk, ms]) => [who.slice(4), { work: Number(work), talk: Number(talk), ms: Number(ms) }]));
}
const resetStatements = () => sql('select pg_stat_statements_reset()');

// --- a person in the app ---------------------------------------------------------------------------------------------------------
async function door() {
  const dir = path.join(process.env.RUNNER_TEMP, `door-${process.env.RULER_NAME ?? ''}`);
  fs.mkdirSync(dir, { recursive: true });
  const [key, cert] = [path.join(dir, 'key.pem'), path.join(dir, 'cert.pem')];
  const made = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-keyout', key, '-out', cert];
  const r = spawnSync('openssl', ['req', '-x509', ...made, '-subj', `/CN=${kit.HOST}`, '-addext', `subjectAltName=DNS:${kit.HOST}`]);
  if (r.status !== 0) throw new Error('openssl made no certificate');
  const { appRequestHeaders } = await app('tooling/beta/beta-front.mjs');
  const site = { upstreamHost: `localhost:${PORTS.customer}`, upstreamOrigin: `http://localhost:${PORTS.customer}` };
  const headers = (req, upgrade) =>
    appRequestHeaders(req.headers, { upgrade, peer: req.socket.remoteAddress, site, publicOrigin: kit.PUBLIC });
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const up = http.request(
      { host: '127.0.0.1', port: PORTS.customer, method: req.method, path: req.url, headers: headers(req, false) },
      (from) => {
        res.writeHead(from.statusCode, from.headers);
        from.pipe(res);
      },
    );
    up.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(PORTS.customer, '127.0.0.1', () => {
      const lines = Object.entries(headers(req, true)).flatMap(([n, v]) => [].concat(v).map((one) => `${n}: ${one}`));
      up.write(`${[`${req.method} ${req.url} HTTP/1.1`, ...lines].join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on('error', () => socket.destroy()).on('close', () => socket.destroy());
    socket.on('error', () => up.destroy()).on('close', () => up.destroy());
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  const spki = new X509Certificate(fs.readFileSync(cert)).publicKey.export({ type: 'spki', format: 'der' });
  return { door: `127.0.0.1:${server.address().port}`, spki: createHash('sha256').update(spki).digest('base64') };
}

const ROOMS = [
  '/home', '/trade', '/trade/futures', '/trade/spot', '/money', '/money/move', '/money/activity', '/uc/account', '/uc/safe',
  '/replay', '/coin/BTC',
];
let bearer = null;
let desk = null;
const heard = new Map();
const acts = new Map();
/** A batch is several questions in one envelope: each is asked alone here, so that each has a number of its own. */
function hear(room, req) {
  const url = new URL(req.url());
  if (url.host !== kit.HOST || !url.pathname.startsWith('/api/')) return;
  const auth = req.headers().authorization;
  if (auth) bearer = auth;
  const trpc = /^\/api\/([^/]+)\/trpc\/(.+)$/.exec(url.pathname);
  if (desk) {
    const name = `${req.method()} ${trpc ? `${trpc[1]} ${decodeURIComponent(trpc[2])}` : url.pathname}`;
    desk.set(name, (desk.get(name) ?? 0) + 1);
  }
  if (req.method() !== 'GET') {
    const name = `${req.method()} ${url.pathname}`;
    acts.set(name, (acts.get(name) ?? 0) + 1);
    return;
  }
  const add = (name, route) => {
    const known = [...heard.values()].filter((q) => q.name === name);
    const same = heard.get(`${name} ${route}`);
    if (same) {
      same.times++;
      same.rooms.add(room);
    } else if (known.length < 2) heard.set(`${name} ${route}`, { name, route, auth: Boolean(auth), times: 1, rooms: new Set([room]) });
    else known[0].times++;
  };
  if (!trpc) return add(`${url.pathname.replace(/0x[0-9a-fA-F]{40}/g, '<wallet>')}`, url.pathname + url.search);
  const names = decodeURIComponent(trpc[2]).split(',');
  const input = url.searchParams.get('input');
  const batch = url.searchParams.get('batch') === '1';
  const inputs = input === null ? {} : JSON.parse(input);
  names.forEach((one, i) => {
    const mine = batch ? inputs[i] : input === null ? undefined : inputs;
    add(`${trpc[1]} ${one}`, `/api/${trpc[1]}/trpc/${one}${mine === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(mine))}`}`);
  });
}

// --- the questions ---------------------------------------------------------------------------------------------------------------
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
function ask(q) {
  return new Promise((resolve, reject) => {
    const from = process.hrtime.bigint();
    const headers = { accept: '*/*', 'accept-encoding': 'identity', ...(q.auth && bearer ? { authorization: bearer } : {}) };
    const req = http.request({ host: '127.0.0.1', port: PORTS.edge, path: q.route, agent, headers }, (res) => {
      let bytes = 0;
      const body = createHash('sha256');
      res.on('data', (d) => {
        bytes += d.length;
        body.update(d);
      });
      res.on('end', () => resolve({ ms: Number(process.hrtime.bigint() - from) / 1e6, status: res.statusCode, bytes, hash: body.digest('hex') }));
    });
    req.setTimeout(20_000, () => req.destroy(new Error('no answer in 20 s')));
    req.on('error', reject);
    req.end();
  });
}
const at = (all, p) => round([...all].sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(p * all.length))]);
async function measureQuestions(questions, procs) {
  const rows = [];
  for (const q of questions) {
    for (let i = 0; i < 5; i++) await ask(q);
    resetStatements();
    const before = cpuNow(procs);
    const from = Date.now();
    const got = [];
    for (let i = 0; i < PER_QUESTION; i++) got.push(await ask(q));
    const seconds = (Date.now() - from) / 1000;
    const cpu = spent(procs, before);
    const db = statements();
    const each = (n) => round(n / PER_QUESTION);
    rows.push({
      name: q.name,
      times: q.times,
      rooms: [...q.rooms],
      status: [...new Set(got.map((g) => g.status))].join(','),
      p50: at(got.map((g) => g.ms), 0.5),
      p95: at(got.map((g) => g.ms), 0.95),
      max: at(got.map((g) => g.ms), 1),
      bytes: got.at(-1).bytes,
      answers: new Set(got.map((g) => g.hash)).size,
      seconds: round(seconds),
      cpuMs: each(sum(cpu)),
      cpuBy: Object.fromEntries(Object.entries(cpu).filter(([, ms]) => ms / PER_QUESTION >= 0.05).map(([k, ms]) => [k, each(ms)])),
      queries: each(Object.values(db).reduce((s, d) => s + d.work, 0)),
      talk: each(Object.values(db).reduce((s, d) => s + d.talk, 0)),
      queriesBy: Object.fromEntries(Object.entries(db).map(([k, d]) => [k, each(d.work)])),
    });
  }
  return rows;
}
const lastMinuteOf = (name) => {
  try {
    const said = fs.readFileSync(path.join(STATE, 'logs', `${name}.log`), 'utf8').split('\n').filter((l) => l.includes('practice.minute'));
    return JSON.parse(said.at(-1));
  } catch {
    return null;
  }
};
async function window(procs, seconds) {
  resetStatements();
  const market = [procs.get('test-venue')].filter(Boolean);
  const heardBefore = heardMb(market);
  const before = cpuNow(procs);
  await wait(seconds * 1000);
  const cpu = spent(procs, before);
  const db = statements();
  return {
    // Two sets on one address don't always get the same share of the market; what one didn't hear, it had no work with.
    marketMbPerMinute: round(((heardMb(market) - heardBefore) * 60) / seconds, 2),
    marketsAway: lastMinuteOf('test-venue')?.away ?? null,
    cpuMsPerMinute: Object.fromEntries(Object.entries(cpu).map(([k, ms]) => [k, round((ms * 60) / seconds, 0)])),
    totalCpuMsPerMinute: round((sum(cpu) * 60) / seconds, 0),
    queriesPerMinute: Object.fromEntries(Object.entries(db).map(([k, d]) => [k, round(((d.work + d.talk) * 60) / seconds, 0)])),
  };
}
const memory = (procs) => Object.fromEntries([...procs].map(([name, pid]) => [name, memoryMb(pid)]));

// --- one service, started again by itself ------------------------------------------------------------------------------------------
function howItRuns(pid) {
  const nul = (file) => fs.readFileSync(`/proc/${pid}/${file}`, 'utf8').split('\0').filter(Boolean);
  const env = Object.fromEntries(nul('environ').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { argv: nul('cmdline'), env, cwd: fs.readlinkSync(`/proc/${pid}/cwd`) };
}
const gone = async (pid) => {
  for (const end = Date.now() + 20_000; Date.now() < end; await wait(20)) {
    try {
      if (/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))) return;
    } catch {
      return;
    }
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {}
};
const healthy = (port) =>
  new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', agent: false, timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false)).on('timeout', () => req.destroy());
  });
async function startAlone(name, how, flags = []) {
  const log = fs.openSync(path.join(STATE, 'logs', `${name}.log`), 'a');
  const from = Date.now();
  const child = spawn(how.argv[0], [...flags, ...how.argv.slice(1)], { cwd: how.cwd, env: how.env, stdio: ['ignore', log, log], detached: true });
  fs.closeSync(log);
  child.unref();
  while (!(await healthy(PORTS[name]))) {
    if (child.exitCode !== null) throw new Error(`${name} ended at its start with ${child.exitCode}`);
    if (Date.now() - from > 60_000) throw new Error(`${name} was not healthy after 60 s`);
    await wait(3);
  }
  return { pid: child.pid, ms: Date.now() - from, cpu: round(cpuMs(child.pid), 0), child };
}
const stopAlone = async (pid) => {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {}
  await gone(pid);
};

// ===================================================================================================================================
const save = () => fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));
result.machine.calibrationMs = calibration();
say('machine', JSON.stringify(result.machine));

const MEMORY = ['memory', 'charts', 'heap'].includes(process.env.RULER_MODE);
const SET = ['set', 'starts'].includes(process.env.RULER_MODE);
const alone = SET || MEMORY ? {} : { LOCAL_STACK_HOST: 'off' };
/** Processor time of everything a start left running, from its first moment on. */
const startCost = (state) => {
  const pids = new Set(Object.values(readJson(stackRecordsFile(state))).map((rec) => rec?.pid).filter((pid) => pid && fs.existsSync(`/proc/${pid}`)));
  pids.add(Number(fs.readFileSync(path.join(state, 'data', 'postgres', 'postmaster.pid'), 'utf8').split('\n')[0]));
  return [...pids].reduce((ms, pid) => ms + cpuMs(pid), 0);
};
const set = SET && (await import('./set.mjs'));
if (SET) {
  process.on('exit', (code) => code && set.failed());
  await set.freshStarts({ stack, STATE, result, say, save, startCost });
  if (process.env.RULER_MODE === 'starts') {
    await set.inTurn('first', () => stack(['start', '--no-admin']));
    await set.againStarts({ result, stack, startCost, STATE, save, say, running, memory, round, sum }, 6);
    await stack(['stop']);
    await set.inTurn('profiled', async () => {
      const again = path.join(OUT, 'again');
      await stack(['start', '--no-admin'], { NODE_OPTIONS: `--cpu-prof --cpu-prof-interval=500 --cpu-prof-dir=${again}` });
      await stack(['stop']);
      for (const file of fs.readdirSync(again)) say(`\n-- a start of the whole set, ${file}\n${topOf(path.join(again, file), REPO, 30)}`);
    });
    process.exit(0);
  }
}
if (!process.env.RULER_MODE) {
  say('\n== the very first start, as every new copy goes through it');
  const timeline = {};
  const whole = await stack(['start', '--no-admin'], {}, timeline);
  result.firstStart = { ms: whole.ms, timeline };
  say(JSON.stringify(result.firstStart));
  say(whole.said);
  await stack(['stop']);
}
say('\n== every service in a process of its own');
const first = SET ? await set.inTurn('first', () => stack(['start', '--no-admin'])) : await stack(['start', '--no-admin'], alone);
say(first.said.slice(-2600));
const gates = spawnSync(process.execPath, ['tooling/scripts/local-test-gates.mjs', 'apply'], { encoding: 'utf8', env: { ...process.env, ...alone } });
if (gates.status !== 0) throw new Error(`gates: ${gates.stderr.slice(-800)}`);
sql('create extension if not exists pg_stat_statements');
if (process.env.RULER_MODE === 'plans') {
  const { plans } = await import('./plans.mjs');
  plans({ sql, say, result, save, round });
  await stack(['stop'], alone);
  process.exit(0);
}

Object.assign(kit.here, {
  sha: process.env.RULER_REF,
  state: STATE,
  exchange: `http://127.0.0.1:${PORTS['test-venue']}`,
  out: path.join(OUT, 'pictures'),
  ...(await door()),
});
fs.mkdirSync(kit.here.out, { recursive: true });
const who = kit.freshTester();
const t = await kit.openTester({});
let room = 'the way in';
t.page.on('request', (r) => hear(room, r));
const wayIn = async () => {
  await kit.signUp(t, who);
  await kit.getFunded(t);
  // Two sets share what the real exchange lets one address read in a minute.
  await kit.allowTrading(t).catch(async (e) => {
    say(kit.why(e), 'once more after a minute');
    await wait(70_000);
    await kit.allowTrading(t);
  });
};
try {
  await (SET ? set.inTurn('way-in', wayIn) : wayIn());
} catch (e) {
  await t.snap('error').catch(() => {});
  throw e;
}
if (process.env.RULER_MODE === 'charts') {
  const { charts } = await import('./charts.mjs');
  const front = async () => { await t.page.goto(`${kit.PUBLIC}/home`).catch(() => {}); await t.settle().catch(() => {}); await t.page.goto('about:blank'); };
  await charts({ stack, say, wait, result, save, bearer: () => bearer, fresh: front, PORTS, STATE });
  await stack(['stop']);
  process.exit(0);
}
if (process.env.RULER_MODE === 'heap') {
  const { spawnSync } = await import('node:child_process');
  const here = new URL('.', import.meta.url).pathname;
  const dir = path.join(STATE, 'ruler-heap');
  fs.mkdirSync(dir, { recursive: true });
  await stack(['stop']);
  await stack(['start', '--no-admin']);
  const procs = running();
  for (const room of ROOMS) { await t.page.goto(`${kit.PUBLIC}${room}`).catch(() => {}); await wait(2500); }
  await t.page.goto(`${kit.PUBLIC}/trade/futures`).catch(() => {});
  await wait(60_000);
  say(JSON.stringify(Object.fromEntries(Object.entries(memory(procs)).map(([n, m]) => [n, m.pssMb]))));
  const parts = [];
  for (const pid of fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      const line = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim();
      if (!/^postgres:|\/postgres |anvil/.test(line)) continue;
      const roll = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
      const of = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(roll)?.[1] ?? 0) / 1024;
      parts.push([line.replace(/127\.0\.0\.1\(\d+\)/, '').slice(0, 70), of('Pss'), of('Private_Dirty')]);
    } catch {}
  }
  const kinds = new Map();
  for (const [line, pss, own] of parts) { const k = kinds.get(line) ?? [0, 0, 0]; k[0] += 1; k[1] += pss; k[2] += own; kinds.set(line, k); }
  say('database and chain:', [...kinds].sort((a, b) => b[1][1] - a[1][1]).map(([line, [n, pss, own]]) => `${n} x ${line}: ${pss.toFixed(1)} MB (own ${own.toFixed(1)})`).join('\n   '));
  for (const [name, pid] of procs) {
    if (!['trade', 'edge', 'test-venue', 'shared host', 'customer'].includes(name)) continue;
    const file = `${dir}/${pid}`;
    // Node opens its inspector on this signal, on one port for all: each closes it again before the next.
    process.kill(pid, 'SIGUSR1');
    await wait(1500);
    const [{ webSocketDebuggerUrl }] = await (await fetch('http://127.0.0.1:9229/json/list')).json();
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((ok) => (ws.onopen = ok));
    const said = new Promise((ok) => (ws.onmessage = ({ data }) => ok(String(data).slice(0, 400))));
    const expression = `(() => {
      const v8 = process.getBuiltinModule('node:v8'); const fs = process.getBuiltinModule('node:fs'); const inspector = process.getBuiltinModule('node:inspector');
      const before = process.memoryUsage();
      v8.writeHeapSnapshot(${JSON.stringify(`${file}.heapsnapshot`)});
      fs.writeFileSync(${JSON.stringify(`${file}.json`)}, JSON.stringify({ before, after: process.memoryUsage(), code: v8.getHeapCodeStatistics(), spaces: v8.getHeapSpaceStatistics().map((s) => [s.space_name, s.space_size, s.space_used_size]) }));
      setTimeout(() => inspector.close(), 300);
      return 'written';
    })()`;
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    say(name, await Promise.race([said, wait(90_000).then(() => 'no answer')]));
    ws.close();
    await wait(1500);
    if (!fs.existsSync(`${file}.json`)) { say(name, 'wrote nothing'); continue; }
    const { before, after, code, spaces } = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'));
    const mbs = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v / 104857.6) / 10])));
    say(`\n== ${name}`, 'before', mbs(before), 'after', mbs(after), 'code', mbs(code));
    say('spaces', spaces.map(([n, size, used]) => `${n} ${Math.round(size / 104857.6) / 10}/${Math.round(used / 104857.6) / 10}`).join(', '));
    const read = spawnSync(process.execPath, ['--max-old-space-size=8000', '--stack-size=4000', `${here}heap-read.mjs`, `${file}.heapsnapshot`, '60'], { encoding: 'utf8', maxBuffer: 64e6 });
    say(read.stdout || read.stderr);
    fs.rmSync(`${file}.heapsnapshot`, { force: true });
  }
  await stack(['stop']);
  process.exit(0);
}
if (MEMORY) {
  const { memoryTrials } = await import('./memory.mjs');
  await memoryTrials({ stack, say, wait, result, save, round, sum, running, memory, window, t, kit, rooms: ROOMS, STATE });
  await stack(['stop']);
  process.exit(0);
}
if (process.env.RULER_MODE === 'heavy') {
  // The exchange's own market-making vault, whose account anybody can read: thousands of trades, as somebody who trades every day has them.
  const VAULT = process.env.RULER_ACCOUNT || '0x010461c14e146ac35fe42271bdc1134ee31c703a';
  const owner = [...heard.values()].map((q) => /0x[0-9a-fA-F]{40}/.exec(decodeURIComponent(q.route))?.[0]).find(Boolean);
  const copy = async (method, name, input) => {
    const route = `http://127.0.0.1:${PORTS.edge}/api/trade/trpc/accountCopy.${name}`;
    const headers = { authorization: bearer, 'content-type': 'application/json' };
    const text = JSON.stringify(input);
    const r = await fetch(method === 'GET' ? `${route}?input=${encodeURIComponent(text)}` : route, { method, headers, ...(method === 'GET' ? {} : { body: text }) });
    const said = await r.json();
    if (!r.ok) throw new Error(`accountCopy.${name}: ${r.status} ${JSON.stringify(said).slice(0, 300)}`);
    return said.result.data;
  };
  const from = Date.now();
  await copy('POST', 'read', { owner, address: VAULT });
  let view;
  for (const end = Date.now() + 300_000; Date.now() < end; await wait(2000)) {
    view = await copy('GET', 'get', { owner });
    if (view.reading?.state === 'failed') throw new Error(`the account was not read: ${view.reading.failure}`);
    if (view.copy?.past?.state === 'here' && !view.copy.past.older) break;
  }
  result.person = { seconds: round((Date.now() - from) / 1000, 0), positions: view.copy?.positions, orders: view.copy?.orders, past: view.copy?.past, refused: view.refused };
  say('the person', JSON.stringify(result.person));
  heard.clear();
}
for (room of ROOMS) {
  await t.page.goto(`${kit.PUBLIC}${room}`).catch((e) => say(`${room}: ${kit.why(e)}`));
  await t.settle();
  await wait(3000);
}
const questions = [...heard.values()].sort((a, b) => b.times - a.times);
result.acts = Object.fromEntries(acts);
const life = bearer && JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString());
say(`\n${questions.length} questions from ${ROOMS.length} rooms; a sign-in lasts ${life ? life.exp - life.iat : '?'} s`);
const fresh = async (then = 'about:blank') => {
  await t.page.goto(`${kit.PUBLIC}/home`);
  await t.settle();
  await t.page.goto(then);
};

if (SET) {
  await set.wholeSet({ result, say, save, window, running, memory, measureQuestions, questions, t, kit, fresh, stack, startCost, STATE, round, sum });
  await t.browser.close();
  await stack(['stop']);
  process.exit(0);
}
let procs = running();
say('processes:', [...procs.keys()].join(', '));
await t.page.goto(`${kit.PUBLIC}/trade/futures`);
await t.settle();
await wait(10_000);
desk = new Map();
result.deskOpen = await window(procs, 45);
result.deskAsks = Object.fromEntries([...desk].sort((a, b) => b[1] - a[1]));
desk = null;
await fresh();
await wait(20_000);
result.idle = await window(procs, 60);
result.memory = memory(procs);
save();
say('\nprocessor ms a minute, nobody there', JSON.stringify(result.idle));
say('processor ms a minute, one desk open', JSON.stringify(result.deskOpen));
say('memory MB', JSON.stringify(result.memory));
say('what one open desk asks in 45 s', JSON.stringify(result.deskAsks));

if (process.env.RULER_MODE === 'record') {
  for (const [name, seconds] of [['test-venue', 75], ['trade', 60]]) {
    const how = howItRuns(procs.get(name));
    await stopAlone(procs.get(name));
    const ear = path.join(import.meta.dirname, 'record-in.mjs');
    how.env = { ...how.env, RECORD_TO: path.join(OUT, `heard-by-${name}.jsonl`) };
    procs.set(name, (await startAlone(name, how, ['--import', pathToFileURL(ear).href])).pid);
    await fresh(`${kit.PUBLIC}/trade/futures`);
    await wait(seconds * 1000);
    for (const q of questions) await ask(q).catch(() => {});
  }
  fs.writeFileSync(path.join(OUT, 'questions.json'), JSON.stringify(questions.map((q) => ({ name: q.name, times: q.times, auth: q.auth })), null, 1));
  await t.browser.close();
  process.exit(0);
}
if (process.env.RULER_MODE === 'try') {
  const { trials } = await import('./trials.mjs');
  await trials({ OUT, REPO, PORTS, STATE, app, say, wait, at, round, result, save, procs, t, kit, fresh, cpuMs, memoryMb, howItRuns, startAlone, stopAlone, familyOf });
  save();
  await t.browser.close();
  process.exit(0);
}
await fresh();
result.questions = await measureQuestions(questions, procs);
save();
const line = (q) =>
  `${String(q.p50).padStart(8)} ${String(q.p95).padStart(8)} ${String(q.cpuMs).padStart(8)} ${String(q.queries).padStart(7)} ${String(q.talk).padStart(6)} ${String(q.bytes).padStart(8)} ${String(q.times).padStart(5)} ${q.status.padEnd(8)} ${q.name}  ${JSON.stringify(q.cpuBy)}`;
say('\n     p50      p95      cpu queries   talk    bytes times status   question');
for (const q of [...result.questions].sort((a, b) => b.p50 - a.p50)) say(line(q));
if (process.env.RULER_MODE === 'heavy') {
  await t.browser.close();
  process.exit(0);
}

say('\n== each part started again by itself');
result.starts = {};
const isNode = (pid) => fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')[0] === process.execPath;
const parts = [...procs].filter(
  ([name, pid]) => fs.existsSync(`services/svc-${name}`) || fs.existsSync(`crates/svc-${name}`) || (name === 'test-venue' && isNode(pid)),
);
const inspectors = new Map();
for (const [i, [name, pid]] of parts.entries()) {
  const how = howItRuns(pid);
  const node = how.argv[0] === process.execPath;
  await stopAlone(pid);
  const runs = [];
  let now;
  for (let go = 0; go < STARTS; go++) {
    now = await startAlone(name, how);
    runs.push({ ms: now.ms, cpu: now.cpu });
    await wait(300);
    await stopAlone(now.pid);
  }
  if (node) {
    const prof = ['--cpu-prof', '--cpu-prof-interval=500', `--cpu-prof-dir=${path.join(OUT, 'profiles')}`];
    now = await startAlone(name, how, [...prof, `--cpu-prof-name=${name}-start.cpuprofile`]);
    await stopAlone(now.pid);
    now = await startAlone(name, how, ['--heap-prof', '--heap-prof-interval=32768', `--heap-prof-dir=${path.join(OUT, 'profiles')}`, `--heap-prof-name=${name}-live.heapprofile`]);
    await wait(4000);
    await stopAlone(now.pid);
    now = await startAlone(name, how, [`--inspect=127.0.0.1:${9300 + i}`]);
    inspectors.set(name, 9300 + i);
  } else now = await startAlone(name, how);
  procs.set(name, now.pid);
  result.starts[name] = { ms: at(runs.map((r) => r.ms), 0.5), cpuMs: at(runs.map((r) => r.cpu), 0.5), runs, node };
  say(name.padEnd(12), JSON.stringify(result.starts[name]));
}
save();

say('\n== the first ask after a start');
await wait(3000);
await fresh();
// The person's own page has warmed some of it, so every part starts once more before each question is asked for the first time.
result.cold = [];
const plain = parts.map(([name]) => [name, howItRuns(procs.get(name))]);
for (const [name] of plain) await stopAlone(procs.get(name));
for (const [name, how] of plain) procs.set(name, (await startAlone(name, how)).pid);
await wait(8000);
for (const q of questions) {
  const got = await ask(q).catch((e) => ({ ms: null, status: kit.why(e) }));
  result.cold.push({ name: q.name, ms: round(got.ms), status: got.status });
}
say([...result.cold].sort((a, b) => b.ms - a.ms).slice(0, 25).map((c) => `${String(c.ms).padStart(8)} ${c.status} ${c.name}`).join('\n'));
save();

/** Talks to one process' own inspector. */
async function inspector(port) {
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())[0];
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) waiting.get(d.id)?.(d);
  };
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      waiting.set(++id, (d) => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { send, close: () => ws.close() };
}
const watched = new Map();
for (const [name, port] of inspectors) {
  const one = await inspector(port);
  await one.send('Profiler.enable');
  await one.send('Profiler.setSamplingInterval', { interval: 500 });
  await one.send('HeapProfiler.enable');
  watched.set(name, one);
}
/** Profiles of every part over the same stretch of time, and what each allocates in it. */
async function profiled(stretch, work, heap = false) {
  await Promise.all([...watched.values()].map((w) => (heap ? w.send('HeapProfiler.startSampling', { samplingInterval: 16384, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }) : w.send('Profiler.start'))));
  await work();
  for (const [name, w] of watched) {
    const { profile } = await w.send(heap ? 'HeapProfiler.stopSampling' : 'Profiler.stop');
    fs.writeFileSync(path.join(OUT, 'profiles', `${name}-${stretch}.${heap ? 'heapprofile' : 'cpuprofile'}`), JSON.stringify(profile));
  }
}
say('\n== an open desk, a quiet minute and the questions, with the profiler on');
await t.page.goto(`${kit.PUBLIC}/trade/futures`);
await t.settle();
await wait(8000);
await profiled('desk', () => wait(45_000));
await profiled('desk', () => wait(30_000), true);
await t.page.goto('about:blank');
await wait(15_000);
await profiled('quiet', () => wait(60_000));
await fresh();
await profiled('questions', async () => {
  for (let i = 0; i < 20; i++) for (const q of questions) await ask(q).catch(() => {});
});
result.heap = {};
for (const [name, w] of watched) {
  await w.send('HeapProfiler.collectGarbage');
  const { result: r } = await w.send('Runtime.evaluate', {
    expression: 'JSON.stringify({...process.memoryUsage(), modules: process.getBuiltinModule("node:v8").getHeapCodeStatistics()})',
  });
  const m = JSON.parse(r.value);
  const mb = (n) => round(n / 1048576, 1);
  result.heap[name] = { usedMb: mb(m.heapUsed), totalMb: mb(m.heapTotal), outsideMb: mb(m.external), rssMb: mb(m.rss), codeMb: mb(m.modules.code_and_metadata_size + m.modules.bytecode_and_metadata_size), sourceMb: mb(m.modules.external_script_source_size) };
  w.close();
}
say('heap after a collection', JSON.stringify(result.heap));
resetStatements();
for (const q of questions) await ask(q).catch(() => {});
result.widestStatements = sql(
  `select r.rolname, calls, round(total_exec_time::numeric,1), rows, left(regexp_replace(query,'\\s+',' ','g'),260) from pg_stat_statements s join pg_roles r on r.oid=s.userid where r.rolname like 'svc_%' order by total_exec_time desc limit 40`,
);
await t.page.goto('about:blank');
await wait(10_000);
resetStatements();
await wait(60_000);
result.quietStatements = sql(
  `select r.rolname, calls, round(total_exec_time::numeric,1), rows, left(regexp_replace(query,'\\s+',' ','g'),200) from pg_stat_statements s join pg_roles r on r.oid=s.userid where r.rolname like 'svc_%' order by calls desc limit 40`,
);
save();
for (const file of fs.readdirSync(path.join(OUT, 'profiles')).sort()) {
  if (!file.endsWith('.cpuprofile')) continue;
  say(`\n-- ${file}`);
  say(topOf(path.join(OUT, 'profiles', file), REPO));
}
say('\n-- statements by time, each question once');
for (const row of result.widestStatements) say(row.join(' | '));
say('\n-- statements in a quiet minute, by count');
for (const row of result.quietStatements) say(row.join(' | '));
for (const [name] of parts) await stopAlone(procs.get(name));

say('\n== the whole set, as it is served');
await stack(['stop'], alone).catch((e) => say(kit.why(e)));
result.whole = { starts: [] };
for (let i = 0; i < 3; i++) {
  const timeline = {};
  const { ms, said } = await stack(['start', '--no-admin'], {}, timeline);
  if (i === 1) say(JSON.stringify(timeline), '\n', said);
  procs = running();
  result.whole.starts.push({ ms, cpuMs: sum(Object.fromEntries([...procs].map(([n, pid]) => [n, cpuMs(pid)]))) });
  if (i < 2) await stack(['stop']);
}
await wait(30_000);
result.whole.idle = await window(procs, 60);
result.whole.memory = memory(procs);
result.whole.memoryTotalMb = round(Object.values(result.whole.memory).reduce((s, m) => s + m.pssMb, 0), 0);
await fresh();
const seconds = [];
for (let i = 0; i < 10; i++) for (const q of questions) seconds.push((await ask(q)).ms);
result.whole.questionsP50 = at(seconds, 0.5);
result.whole.questionsP95 = at(seconds, 0.95);
save();
say(JSON.stringify(result.whole, null, 1));
await t.browser.close();
await stack(['stop']);
await stack(['start', '--no-admin'], { NODE_OPTIONS: `--cpu-prof --cpu-prof-interval=500 --cpu-prof-dir=${path.join(OUT, 'again')}` });
await stack(['stop']);
for (const file of fs.readdirSync(path.join(OUT, 'again'))) {
  say(`\n-- a start of the whole set, ${file}`);
  say(topOf(path.join(OUT, 'again', file), REPO, 30));
}
process.exit(0);
