#!/usr/bin/env node
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

export const WATCHABLE = ['edge', 'trade', 'identity', 'ws', 'market', 'execution', 'test-venue', 'postgres'];

export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)));
  return sorted[rank - 1];
}

export function latencySummary(ms) {
  const r = (v) => (v === null ? null : Math.round(v * 10) / 10);
  return { n: ms.length, p50: r(quantile(ms, 0.5)), p99: r(quantile(ms, 0.99)), max: r(quantile(ms, 1)) };
}

export function parseArgs(argv) {
  const out = {
    seconds: 30,
    wave: 8,
    paceMs: 1000,
    subscribers: [1, 100, 1000],
    moves: 10,
    json: null,
    md: null,
    label: 'run',
    profile: null,
    bar: false,
    identityProfile: null,
    maxCpu: {},
  };
  for (let i = 0; i < argv.length; i++) {
    const [flag, value] = [argv[i], argv[i + 1]];
    const num = () => {
      const n = Number(value);
      if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${flag} takes a whole number above zero, not ${JSON.stringify(value)}`);
      i++;
      return n;
    };
    try {
      if (flag === '--seconds') out.seconds = num();
      else if (flag === '--wave') out.wave = num();
      else if (flag === '--pace-ms') out.paceMs = num();
      else if (flag === '--moves') out.moves = num();
      else if (flag === '--subscribers') {
        out.subscribers = String(value ?? '')
          .split(',')
          .map(Number);
        if (!out.subscribers.length || out.subscribers.some((n) => !Number.isSafeInteger(n) || n < 1))
          throw new Error(`--subscribers takes counts like 1,100,1000, not ${JSON.stringify(value)}`);
        i++;
      } else if (flag === '--max-cpu') {
        const m = /^([a-z-]+)=(\d+(?:\.\d+)?)$/.exec(String(value ?? ''));
        if (!m || !WATCHABLE.includes(m[1]))
          throw new Error(`--max-cpu takes <process>=<ms> with a process from ${WATCHABLE.join(', ')}, not ${JSON.stringify(value)}`);
        out.maxCpu[m[1]] = Number(m[2]);
        i++;
      } else if (flag === '--identity-profile') {
        if (!value) throw new Error(`${flag} needs a value`);
        out.identityProfile = value;
        i++;
      } else if (flag === '--bar') out.bar = true;
      else if (flag === '--json' || flag === '--md' || flag === '--label' || flag === '--profile') {
        if (!value) throw new Error(`${flag} needs a value`);
        out[flag.slice(2)] = value;
        i++;
      } else throw new Error(`unknown argument ${flag}`);
    } catch (error) {
      return { error: error.message };
    }
  }
  return out;
}

export function parseStat(text) {
  const close = text.lastIndexOf(')');
  const rest = text.slice(close + 2).split(' ');
  return { pid: Number(text.slice(0, text.indexOf(' '))), ppid: Number(rest[1]), cpuTicks: Number(rest[11]) + Number(rest[12]) };
}

export function treeOf(pid, parents) {
  const kids = new Map();
  for (const [child, parent] of Object.entries(parents)) {
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(Number(child));
  }
  const out = [];
  const walk = (p) => {
    out.push(p);
    for (const k of kids.get(p) ?? []) walk(k);
  };
  if (pid in parents) walk(pid);
  return out;
}

export function bookKeeper() {
  const bids = new Map();
  return {
    apply(frame) {
      if (frame.type === 'snapshot') {
        bids.clear();
        for (const [p, q] of frame.bids ?? []) bids.set(p, q);
      } else if (frame.type === 'delta') {
        for (const [p, q] of frame.bids ?? []) {
          if (Number(q) === 0) bids.delete(p);
          else bids.set(p, q);
        }
      } else return false;
      return true;
    },
    bestBid() {
      let best = null;
      for (const p of bids.keys()) if (best === null || Number(p) > best) best = Number(p);
      return best;
    },
  };
}

export function readFrames(buffer) {
  const frames = [];
  let at = 0;
  while (buffer.length - at >= 2) {
    const op = buffer[at] & 0x0f;
    let len = buffer[at + 1] & 0x7f;
    let head = 2;
    if (len === 126) {
      if (buffer.length - at < 4) break;
      len = buffer.readUInt16BE(at + 2);
      head = 4;
    } else if (len === 127) {
      if (buffer.length - at < 10) break;
      len = Number(buffer.readBigUInt64BE(at + 2));
      head = 10;
    }
    if (buffer.length - at < head + len) break;
    frames.push({ op, payload: buffer.subarray(at + head, at + head + len) });
    at += head + len;
  }
  return { frames, rest: buffer.subarray(at) };
}

export function clientFrame(op, payload = Buffer.alloc(0)) {
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | op, 0x80 | len]) : Buffer.from([0x80 | op, 0x80 | 126, len >> 8, len & 0xff]);
  const body = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
  return Buffer.concat([head, mask, body]);
}

export function loopbackFor(n, base = 10) {
  const k = base + n;
  return `127.0.${Math.floor(k / 250)}.${(k % 250) + 2}`;
}

export function barMisses(order, { seconds, paceMs }) {
  const asked = order.testers * Math.floor((seconds * 1000) / paceMs);
  const misses = [];
  if (order.cycles < Math.ceil(asked * 0.95)) misses.push(`${order.cycles} of ${asked} cycles asked done, under 95%`);
  if (order.place.p99 === null || order.place.p99 >= 500) misses.push(`place p99 ${order.place.p99} ms, not under 500 ms`);
  if (order.errorRate > 0) misses.push(`error rate ${(order.errorRate * 100).toFixed(2)}%, not 0%`);
  return misses;
}

export function recordsCodeReach(cmdline) {
  return cmdline.split('\0').some((arg) => arg.endsWith('/service-reach.mjs'));
}

export function busyCores(before, after, wallMs) {
  const ticks = (line) => line.trim().split(/\s+/).slice(1).map(Number);
  const [a, b] = [ticks(before), ticks(after)];
  const total = b.slice(0, 8).reduce((x, y) => x + y, 0) - a.slice(0, 8).reduce((x, y) => x + y, 0);
  const idle = b[3] + b[4] - (a[3] + a[4]);
  return Math.round((((total - idle) * 1000) / CLK_TCK / wallMs) * 100) / 100;
}

export function placeOf(url, root = ROOT) {
  if (!url) return 'V8 / native';
  if (url.startsWith('node:')) return 'Node internals';
  let file = url;
  try {
    if (url.startsWith('file:')) file = fileURLToPath(url);
  } catch {
  }
  const nm = file.lastIndexOf('/node_modules/');
  if (nm >= 0) {
    const parts = file.slice(nm + 14).split('/');
    return `npm ${parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]}`;
  }
  const rel = path.relative(root, file);
  return rel.startsWith('..') ? file : rel;
}

export function profileSummary(profile, { n = 25, cycles = 1, root = ROOT } = {}) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const selfUs = new Map();
  let totalUs = 0;
  profile.samples.forEach((id, i) => {
    const us = profile.timeDeltas[i + 1] ?? profile.timeDeltas[i] ?? 0;
    selfUs.set(id, (selfUs.get(id) ?? 0) + us);
    totalUs += us;
  });
  const fns = new Map();
  const places = new Map();
  const parentOf = new Map();
  for (const node of profile.nodes) for (const c of node.children ?? []) parentOf.set(c, node.id);
  const own = (node) => /^(services|packages)\//.test(placeOf(node.callFrame?.url, root));
  const ownCallers = new Map();
  for (const [id, us] of selfUs) {
    const f = byId.get(id)?.callFrame ?? {};
    const special = /^\(.*\)$/.test(f.functionName ?? '');
    const place = special ? f.functionName : placeOf(f.url, root);
    const key = special ? f.functionName : `${f.functionName || '(anonymous)'} ${place}:${(f.lineNumber ?? 0) + 1}`;
    fns.set(key, (fns.get(key) ?? 0) + us);
    places.set(place, (places.get(place) ?? 0) + us);
    if (f.functionName === '(idle)') continue;
    let up = byId.get(id);
    while (up && !own(up)) up = byId.get(parentOf.get(up.id));
    const caller = up
      ? `${up.callFrame.functionName || '(anonymous)'} ${placeOf(up.callFrame.url, root)}:${up.callFrame.lineNumber + 1}`
      : '(no own frame above it)';
    ownCallers.set(caller, (ownCallers.get(caller) ?? 0) + us);
  }
  const rows = (m) =>
    [...m]
      .sort((a, b) => b[1] - a[1])
      .map(([name, us]) => ({
        name,
        msPerCycle: Math.round((us / 1000 / cycles) * 100) / 100,
        share: totalUs ? Math.round((us / totalUs) * 1000) / 10 : 0,
      }));
  return {
    sampledMs: Math.round(totalUs / 1000),
    cycles,
    functions: rows(fns).slice(0, n),
    places: rows(places).slice(0, n),
    ownCallers: rows(ownCallers).slice(0, n),
  };
}

export function requestsByPath(logText, cycles) {
  const counts = new Map();
  for (const line of logText.split('\n')) {
    if (!line.includes('"incoming request"')) continue;
    let req;
    try {
      req = JSON.parse(line).req;
    } catch {
      continue;
    }
    if (!req?.url) continue;
    const pathOnly = String(req.url)
      .split('?')[0]
      .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:id')
      .replace(/\/(?:0x)?[0-9a-f]{16,}(?=\/|$)/gi, '/:id')
      .replace(/\/\d+(?=\/|$)/g, '/:id');
    const key = `${req.method} ${pathOnly}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => ({ name, perCycle: Math.round((n / Math.max(1, cycles)) * 100) / 100 }));
}

export function overCeilings(orders, maxCpu) {
  const out = [];
  for (const o of orders)
    for (const [process, ceiling] of Object.entries(maxCpu)) {
      const ms = o.cpuPerCycleMs[process];
      if (ms === undefined || ms > ceiling) out.push({ process, load: o.load, msPerCycle: ms ?? null, ceiling });
    }
  return out;
}

export function markdown(report) {
  const lines = [`### Desk bench: ${report.label} (${report.at}, ${report.commit ?? 'unknown commit'})`, ''];
  lines.push(`Stack: ${report.stack}`, '');
  lines.push('**Orders** (place then cancel through our door, each signed by the tester; ms)', '');
  lines.push('| load | testers | cycles | place p50 | place p99 | cancel p50 | cancel p99 | error rate | errors |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const o of report.orders)
    lines.push(
      `| ${o.load} | ${o.testers} | ${o.cycles} | ${o.place.p50} | ${o.place.p99} | ${o.cancel.p50} | ${o.cancel.p99} | ${(o.errorRate * 100).toFixed(2)}% | ${
        Object.entries(o.errors)
          .map(([k, v]) => `${k} ×${v}`)
          .join(', ') || 'none'
      } |`,
    );
  lines.push('', '**CPU per order cycle** (ms of CPU each process spent per place-and-cancel cycle tried)', '');
  const procs = report.orders[0] ? Object.keys(report.orders[0].cpuPerCycleMs) : [];
  lines.push(`| load | ${procs.join(' | ')} |`, `|---|${procs.map(() => '---|').join('')}`);
  for (const o of report.orders) lines.push(`| ${o.load} | ${procs.map((p) => o.cpuPerCycleMs[p] ?? '-').join(' | ')} |`);
  lines.push(
    '',
    "**The machine under each order load** (cores busy on the whole machine, the bench's own signing and calls among them)",
    '',
    '| load | cores | busy cores | the bench itself |',
    '|---|---|---|---|',
    ...report.orders.map(
      (o) => `| ${o.load} | ${o.machine?.cores ?? '-'} | ${o.machine?.busyCores ?? '-'} | ${o.machine?.benchCores ?? '-'} |`,
    ),
  );
  lines.push('', '**Live data** (svc-ws public book stream, BTC-PERP; delay from the venue move to the frame showing it, ms)', '');
  lines.push('| subscribers | connected | moves | msgs/s (all) | delay p50 | delay p99 | delay max | ws CPU % | trade CPU % |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const l of report.live)
    lines.push(
      `| ${l.subscribers} | ${l.connected} | ${l.moves} | ${l.messagesPerSecond} | ${l.delay.p50} | ${l.delay.p99} | ${l.delay.max} | ${l.cpuPercent.ws ?? '-'} | ${l.cpuPercent.trade ?? '-'} |`,
    );
  lines.push('', '**Memory** (resident, MiB; a load column is the peak during it)', '');
  const phases = Object.keys(report.memory[Object.keys(report.memory)[0]] ?? {});
  lines.push(`| service | ${phases.join(' | ')} |`, `|---|${phases.map(() => '---|').join('')}`);
  for (const [svc, row] of Object.entries(report.memory))
    lines.push(`| ${svc} | ${phases.map((p) => row[p] ?? 'not running').join(' | ')} |`);
  const profileTables = (p, title, unit) =>
    lines.push(
      '',
      title,
      '',
      `| where | ${unit} | share |`,
      '|---|---|---|',
      ...p.places.map((r) => `| ${r.name} | ${r.msPerCycle} | ${r.share}% |`),
      '',
      `| function | ${unit} | share |`,
      '|---|---|---|',
      ...p.functions.map((r) => `| \`${r.name.replaceAll('|', '\\|')}\` | ${r.msPerCycle} | ${r.share}% |`),
    );
  if (report.profile)
    profileTables(
      report.profile,
      `**svc-trade's CPU profile under the ${report.profile.load} order load** (self time, ${report.profile.sampledMs} ms sampled over ${report.profile.cycles} cycles)`,
      'ms per cycle',
    );
  if (report.liveProfile)
    profileTables(
      report.liveProfile,
      `**svc-trade's CPU profile at ${report.liveProfile.load}** (self time, ${report.liveProfile.sampledMs} ms sampled)`,
      'ms',
    );
  if (report.identityProfile) {
    const p = report.identityProfile;
    profileTables(
      p,
      `**svc-identity's CPU profile under one more ${p.load} order load** (no figure above counts it; self time, ${p.sampledMs} ms sampled over ${p.cycles} cycles)`,
      'ms per cycle',
    );
    lines.push(
      '',
      '| our own nearest caller | ms per cycle | share |',
      '|---|---|---|',
      ...p.ownCallers.map((r) => `| \`${r.name.replaceAll('|', '\\|')}\` | ${r.msPerCycle} | ${r.share}% |`),
      '',
      '| request svc-identity took (its log) | per cycle |',
      '|---|---|',
      ...(p.requests?.length ? p.requests.map((r) => `| \`${r.name}\` | ${r.perCycle} |`) : ['| none read | - |']),
    );
  }
  if (report.identityIdleProfile)
    profileTables(
      report.identityIdleProfile,
      `**svc-identity's CPU profile over ${report.identityIdleProfile.load}** (self time, ${report.identityIdleProfile.sampledMs} ms sampled)`,
      'ms per second',
    );
  if (report.ceilings) {
    const over = report.ceilings.over;
    lines.push(
      '',
      over.length
        ? `**Over its ceiling:** ${over.map((o) => `${o.process} at ${o.load}: ${o.msPerCycle ?? 'no figure'} ms per cycle (ceiling ${o.ceiling})`).join('; ')}`
        : `**Within every ceiling:** ${Object.entries(report.ceilings.max)
            .map(([k, v]) => `${k} ≤ ${v} ms per cycle`)
            .join(', ')}`,
    );
  }
  if (report.bar) lines.push('', report.bar.length ? `**Bar (#12338): missed** — ${report.bar.join('; ')}` : '**Bar (#12338): held**');
  if (report.notes.length) lines.push('', ...report.notes.map((n) => `- ${n}`));
  return `${lines.join('\n')}\n`;
}

const facts = await import(pathToFileURL(path.join(ROOT, 'tooling/scripts/local-test-facts.mjs')).href);
const STATE = facts.localStackState();
const EDGE = facts.stackUrl('edge');
const ORIGIN = facts.stackUrl('customer');
const VENUE = facts.stackUrl('test-venue');
const WS_PORT = facts.STACK_PORTS.ws;
const DEVICE_KEY = facts.LOCAL_TEST_DEVICE_KEY;
const WATCHED = WATCHABLE.filter((n) => n !== 'postgres');
const MEMORY_OF = ['trade', 'ws', 'market'];
const SYMBOL = 'BTC-PERP';
const CLK_TCK = 100;

function parents() {
  const out = {};
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      out[d] = parseStat(fs.readFileSync(`/proc/${d}/stat`, 'utf8')).ppid;
    } catch {
    }
  }
  return out;
}

function roots() {
  const recs = facts.stackRecords(STATE);
  const out = {};
  for (const name of WATCHED) {
    const pid = recs[name]?.pid;
    if (Number.isInteger(pid) && fs.existsSync(`/proc/${pid}`)) out[name] = pid;
  }
  try {
    const pg = Number(fs.readFileSync(path.join(STATE, 'data', 'postgres', 'postmaster.pid'), 'utf8').split('\n')[0]);
    if (fs.existsSync(`/proc/${pg}`)) out.postgres = pg;
  } catch {
  }
  return out;
}

function sample(rootPids) {
  const ppids = parents();
  const out = {};
  for (const [name, pid] of Object.entries(rootPids)) {
    let rssKiB = 0;
    let cpuTicks = 0;
    for (const p of treeOf(pid, ppids)) {
      try {
        rssKiB += Number(/VmRSS:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${p}/status`, 'utf8'))?.[1] ?? 0);
        cpuTicks += parseStat(fs.readFileSync(`/proc/${p}/stat`, 'utf8')).cpuTicks;
      } catch {
      }
    }
    out[name] = { rssKiB, cpuTicks };
  }
  return out;
}

async function watched(rootPids, fn) {
  const first = sample(rootPids);
  const peak = Object.fromEntries(Object.entries(first).map(([k, v]) => [k, v.rssKiB]));
  const timer = setInterval(() => {
    for (const [k, v] of Object.entries(sample(rootPids))) peak[k] = Math.max(peak[k] ?? 0, v.rssKiB);
  }, 500);
  const t0 = performance.now();
  const statBefore = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
  const benchBefore = process.cpuUsage();
  try {
    const result = await fn();
    const wallMs = performance.now() - t0;
    const last = sample(rootPids);
    for (const [k, v] of Object.entries(last)) peak[k] = Math.max(peak[k] ?? 0, v.rssKiB);
    const cpuMs = Object.fromEntries(Object.keys(first).map((k) => [k, ((last[k].cpuTicks - first[k].cpuTicks) * 1000) / CLK_TCK]));
    const bench = process.cpuUsage(benchBefore);
    const machine = {
      cores: os.availableParallelism(),
      busyCores: busyCores(statBefore, fs.readFileSync('/proc/stat', 'utf8').split('\n')[0], wallMs),
      benchCores: Math.round(((bench.user + bench.system) / 1000 / wallMs) * 100) / 100,
    };
    return { result, peakMiB: Object.fromEntries(Object.entries(peak).map(([k, v]) => [k, Math.round(v / 1024)])), cpuMs, wallMs, machine };
  } finally {
    clearInterval(timer);
  }
}

async function profiled(pid, fn) {
  process.kill(pid, 'SIGUSR1');
  let target = null;
  for (let i = 0; i < 50 && !target; i++) {
    await new Promise((r) => setTimeout(r, 100));
    target = await fetch('http://127.0.0.1:9229/json/list')
      .then((r) => r.json())
      .then((list) => list[0]?.webSocketDebuggerUrl ?? null)
      .catch(() => null);
  }
  if (!target) throw new Error(`process ${pid} opened no inspector on 127.0.0.1:9229 after SIGUSR1`);
  const ws = new WebSocket(target);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error(`the inspector at ${target} refused the socket`));
  });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(`inspector: ${JSON.stringify(m.error)}`));
    else w.resolve(m.result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      waiting.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  try {
    const seen = await send('Runtime.evaluate', { expression: 'process.pid', returnByValue: true });
    if (seen.result?.value !== pid) throw new Error(`the inspector on 127.0.0.1:9229 is process ${seen.result?.value}'s, not ${pid}'s`);
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 1000 });
    await send('Profiler.start');
    const result = await fn();
    const { profile } = await send('Profiler.stop');
    return { result, profile };
  } finally {
    ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression: 'process._debugEnd()' } }));
    await new Promise((r) => setTimeout(r, 200));
    ws.close();
  }
}

function call(agent, method, url, { body, token } = {}) {
  const u = new URL(url);
  const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const req = http.request(
      {
        agent,
        host: u.hostname,
        port: u.port,
        path: `${u.pathname}${u.search}`,
        method,
        headers: {
          origin: ORIGIN,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = text;
          try {
            parsed = JSON.parse(text);
          } catch {
          }
          resolve({ status: res.statusCode, body: parsed, ms: performance.now() - t0 });
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`${method} ${u.pathname} took over 30 s`)));
    if (data) req.write(data);
    req.end();
  });
}

const agentFrom = (localAddress) => new http.Agent({ keepAlive: true, maxSockets: 4, localAddress });
const trpcData = (res) => res.body?.result?.data;
const short = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;

let privateKeyToAccount;
let readLatestEmailConfirmToken;
let gates;
async function loadTools() {
  const require = createRequire(path.join(ROOT, 'apps/customer/package.json'));
  ({ privateKeyToAccount } = await import(pathToFileURL(require.resolve('viem/accounts')).href));
  ({ readLatestEmailConfirmToken } = await import(pathToFileURL(path.join(ROOT, 'tooling/scripts/local-test-state.mjs')).href));
  gates = await import(pathToFileURL(path.join(ROOT, 'tooling/scripts/local-test-gates.mjs')).href);
}

async function venue(p, body) {
  const res = await call(venueAgent, body === undefined ? 'GET' : 'POST', `${VENUE}${p}`, { body });
  if (res.status !== 200) throw new Error(`TEST venue ${p}: ${short(res)}`);
  return res.body;
}
const venueAgent = agentFrom('127.0.0.1');

async function makeTester(n, tag) {
  const agent = agentFrom(loopbackFor(n));
  const handle = `bench_${tag}_${n}`;
  const who = {
    handle,
    email: `${handle.replace(/_/g, '-')}@local-test.invalid`,
    password: `TEST-${crypto.randomBytes(12).toString('base64url')}-9a`,
  };
  const reg = await call(agent, 'POST', `${EDGE}/api/identity/trpc/auth.register`, {
    body: { handle: who.handle, email: who.email, password: who.password, deviceKey: DEVICE_KEY },
  });
  const token = trpcData(reg)?.accessToken;
  if (!token) throw new Error(`register ${handle}: ${short(reg)}`);
  who.userId = trpcData(reg).userId;
  const outbox = path.join(STATE, 'email-outbox.log');
  const asked = await call(agent, 'POST', `${EDGE}/api/identity/trpc/auth.requestEmailConfirmation`, { body: {}, token });
  if (asked.status !== 200) throw new Error(`email proof ${handle}: ${short(asked)}`);
  let confirm = null;
  for (let i = 0; i < 40 && !confirm; i++) {
    confirm = readLatestEmailConfirmToken(fs.readFileSync(outbox, 'utf8'), who.email);
    if (!confirm) await new Promise((r) => setTimeout(r, 250));
  }
  if (!confirm) throw new Error(`no LOCAL-TEST confirm link reached ${who.email}`);
  const confirmed = await call(agent, 'POST', `${EDGE}/api/identity/trpc/auth.confirmEmail`, { body: { token: confirm } });
  if (confirmed.status !== 200) throw new Error(`email confirm ${handle}: ${short(confirmed)}`);
  let kyc;
  for (let attempt = 1; attempt <= 5; attempt++) {
    kyc = await call(agent, 'POST', `${EDGE}/api/identity/trpc/kyc.submit`, {
      body: { tier: 'full', jurisdiction: gates.MARKERS.kycJurisdiction },
      token,
    });
    if (kyc.body?.error?.data?.cause?.code !== '40001') break;
    await new Promise((r) => setTimeout(r, 200 * attempt));
  }
  if (!trpcData(kyc)?.id) throw new Error(`kyc.submit ${handle}: ${short(kyc)}`);
  const key = privateKeyToAccount(`0x${crypto.randomBytes(32).toString('hex')}`);
  return { n, who, agent, key, owner: key.address.toLowerCase() };
}

async function readyTester(t, chainId) {
  const login = await call(t.agent, 'POST', `${EDGE}/api/identity/trpc/auth.login`, {
    body: { identifier: t.who.email, password: t.who.password, deviceKey: DEVICE_KEY },
  });
  t.token = trpcData(login)?.accessToken;
  if (!t.token) throw new Error(`login ${t.who.handle}: ${short(login)}`);
  const { venue: v } = await venue('/venue');
  const account = { venueId: v.id, owner: t.owner, subAccount: null };
  await venue('/test/deposit', {
    account,
    asset: 'USDC',
    amount: '100000',
    depositRef: `${chainId}:0x${crypto.randomBytes(32).toString('hex')}:0`,
  });
  const status = await call(t.agent, 'GET', `${EDGE}/api/v1/venue/status`, { token: t.token });
  if (status.status !== 200) throw new Error(`venue status: ${short(status)}`);
  if (status.body.builder) {
    const r = await doorAct(
      t,
      { kind: 'approve_builder_fee', builder: status.body.builder.address, maxFeeBps: status.body.builder.feeBps },
      `approve-builder:${t.owner}:bench`,
    );
    if (!r.ok) throw new Error(`builder approval ${t.who.handle}: ${r.error}`);
  }
  const lev = await doorAct(
    t,
    { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 10_000, marginMode: 'isolated' },
    `leverage:${t.owner}:${SYMBOL}-1x-bench`,
  );
  if (!lev.ok) throw new Error(`leverage ${t.who.handle}: ${lev.error}`);
}

async function doorAct(t, intent, actionKey = null) {
  const owner = t.owner;
  const prepared = await call(t.agent, 'POST', `${EDGE}/api/v1/venue/prepare`, {
    body: { owner, subAccount: null, signer: { role: 'owner', address: owner }, intent, actionKey },
    token: t.token,
  });
  if (prepared.status !== 200)
    return {
      ok: false,
      ms: prepared.ms,
      error: `prepare ${prepared.status} ${prepared.body?.intafacedCode ?? prepared.body?.refusal?.code ?? ''}`.trim(),
    };
  const typed = prepared.body.prepared.typedData;
  const signature = await t.key.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  const sent = await call(t.agent, 'POST', `${EDGE}/api/v1/venue/submit`, {
    body: { actionKey: prepared.body.actionKey, signature: { digest: prepared.body.prepared.digest, signature, signedBy: owner } },
    token: t.token,
  });
  const ms = prepared.ms + sent.ms;
  if (sent.status !== 200) return { ok: false, ms, error: `submit ${sent.status} ${sent.body?.intafacedCode ?? ''}`.trim() };
  const outcome = sent.body?.outcome;
  if (!outcome?.definite || !outcome?.accepted)
    return { ok: false, ms, error: `venue ${outcome?.refusal?.code ?? outcome?.code ?? 'not accepted'}` };
  return { ok: true, ms };
}

async function orderLoad(testers, { seconds, paceMs, price, tag }) {
  const place = [];
  const cancel = [];
  const errors = {};
  let cycles = 0;
  const until = Date.now() + seconds * 1000;
  const err = (e) => (errors[e] = (errors[e] ?? 0) + 1);
  await Promise.all(
    testers.map(async (t, i) => {
      await new Promise((r) => setTimeout(r, (paceMs * i) / testers.length));
      for (let k = 0; Date.now() < until; k++) {
        const began = Date.now();
        const clientOrderKey = `order:${t.owner}:bench-${tag}-${k}`;
        cycles++;
        try {
          const p = await doorAct(t, {
            kind: 'place_order',
            symbol: SYMBOL,
            side: 'buy',
            type: 'limit',
            amount: '0.001',
            price,
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey,
          });
          if (!p.ok) err(p.error);
          else {
            place.push(p.ms);
            const c = await doorAct(t, { kind: 'cancel_order', symbol: SYMBOL, clientOrderKey });
            if (c.ok) cancel.push(c.ms);
            else err(c.error);
          }
        } catch (e) {
          err(String(e.message ?? e).slice(0, 80));
        }
        const wait = began + paceMs - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
    }),
  );
  const failed = Object.values(errors).reduce((a, b) => a + b, 0);
  return { cycles, place: latencySummary(place), cancel: latencySummary(cancel), errors, errorRate: cycles ? failed / cycles : 0 };
}

function subscribe(market, localAddress) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: '127.0.0.1', port: WS_PORT, localAddress });
    const sub = { sock, book: bookKeeper(), frames: 0, onFrame: null, open: false };
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    const fail = (e) => (sub.open ? null : reject(e));
    sock.setNoDelay(true);
    sock.on('error', fail);
    sock.on('close', () => {
      if (!sub.open) reject(new Error(`closed before the snapshot (${localAddress})`));
      sub.open = false;
    });
    sock.on('connect', () => {
      sock.write(
        [
          `GET /stream?market=${encodeURIComponent(market)} HTTP/1.1`,
          `Host: 127.0.0.1:${WS_PORT}`,
          `Origin: ${ORIGIN}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n'),
      );
    });
    sock.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = buffer.subarray(0, end).toString('utf8');
        if (!head.startsWith('HTTP/1.1 101')) return reject(new Error(`no upgrade: ${head.split('\r\n')[0]}`));
        upgraded = true;
        buffer = buffer.subarray(end + 4);
      }
      const { frames, rest } = readFrames(buffer);
      buffer = Buffer.from(rest);
      const at = performance.now();
      for (const f of frames) {
        if (f.op === 0x9) sock.write(clientFrame(0xa, f.payload));
        else if (f.op === 0x8) sock.end();
        else if (f.op === 0x1) {
          sub.frames++;
          let frame;
          try {
            frame = JSON.parse(f.payload.toString('utf8'));
          } catch {
            continue;
          }
          if (sub.book.apply(frame) && frame.type === 'snapshot' && !sub.open) {
            sub.open = true;
            resolve(sub);
          }
          sub.onFrame?.(at);
        }
      }
    });
  });
}

async function liveLoad(count, { moves, market, mid }) {
  const subs = [];
  const refused = {};
  for (let i = 0; i < count; i += 50) {
    const batch = await Promise.allSettled(
      Array.from({ length: Math.min(50, count - i) }, (_, j) => subscribe(market, loopbackFor(i + j, 1000))),
    );
    for (const r of batch) {
      if (r.status === 'fulfilled') subs.push(r.value);
      else
        refused[String(r.reason?.message ?? r.reason).slice(0, 80)] =
          (refused[String(r.reason?.message ?? r.reason).slice(0, 80)] ?? 0) + 1;
    }
  }
  const delays = [];
  const framesBefore = subs.reduce((a, s) => a + s.frames, 0);
  const t0 = performance.now();
  const up = mid + 300;
  const down = mid - 300;
  let missed = 0;
  for (let m = 0; m < moves; m++) {
    const target = m % 2 === 0 ? up : down;
    const threshold = (up + down) / 2;
    const shows = (s) => (target > threshold ? (s.book.bestBid() ?? 0) > threshold : (s.book.bestBid() ?? Infinity) < threshold);
    const moved = performance.now();
    const seen = subs.map(
      (s) =>
        new Promise((resolve) => {
          if (shows(s)) return resolve(performance.now() - moved);
          const timer = setTimeout(() => {
            s.onFrame = null;
            resolve(null);
          }, 5000);
          s.onFrame = (at) => {
            if (!shows(s)) return;
            clearTimeout(timer);
            s.onFrame = null;
            resolve(at - moved);
          };
        }),
    );
    await venue('/test/ladder-mid', { symbol: SYMBOL, price: String(target) });
    for (const d of await Promise.all(seen)) {
      if (d === null) missed++;
      else delays.push(d);
    }
    const wait = moved + 1000 - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  const seconds = (performance.now() - t0) / 1000;
  const frames = subs.reduce((a, s) => a + s.frames, 0) - framesBefore;
  for (const s of subs) s.sock.destroy();
  await venue('/test/ladder-mid', { symbol: SYMBOL, price: String(mid) });
  return {
    subscribers: count,
    connected: subs.length,
    refused,
    moves,
    missed,
    messagesPerSecond: Math.round(frames / seconds),
    delay: latencySummary(delays),
  };
}

async function main(opts) {
  if (process.platform !== 'linux') {
    console.error('desk-bench: Linux only (it reads /proc); run it on CI or the box');
    return 1;
  }
  await loadTools();
  const v = await venue('/venue').catch((e) => ({ error: e.message }));
  if (v.label !== 'TEST') {
    console.error(
      `desk-bench: no TEST venue at ${VENUE} (${v.error ?? JSON.stringify(v).slice(0, 200)}): start the stack with LOCAL_STACK_USER_VENUE=on`,
    );
    return 1;
  }
  const rootPids = roots();
  for (const need of ['edge', 'trade', 'ws']) {
    if (!rootPids[need]) {
      console.error(`desk-bench: the stack in ${STATE} runs no ${need}; start it first`);
      return 1;
    }
  }
  const recording = Object.entries(rootPids).filter(([name, pid]) => {
    if (name === 'postgres') return false;
    try {
      return recordsCodeReach(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'));
    } catch {
      return false;
    }
  });
  if (recording.length) {
    console.error(
      `desk-bench: ${recording.map(([n]) => n).join(', ')} run the code-reach recorder the beta does not: start the stack with LOCAL_STACK_CODE_REACH=off`,
    );
    return 1;
  }
  const notes = [];
  for (const name of ['market', 'execution'])
    if (!rootPids[name])
      notes.push(
        `svc-${name} is not running on this stack (the beta's launch-desk profile starts neither svc-market nor svc-execution: tooling/scripts/local-stack-profile.mjs), so it has no figure here.`,
      );
  notes.push(
    'A desk order goes svc-edge → svc-trade (venue door: prepare, then submit) → the venue; svc-execution is the operator OMS and carries no customer order (services/svc-execution/README.md).',
  );

  const memory = Object.fromEntries(MEMORY_OF.map((s) => [`svc-${s}`, {}]));
  const atRest = [];
  for (let i = 0; i < 5; i++) {
    atRest.push(sample(rootPids));
    await new Promise((r) => setTimeout(r, 1000));
  }
  for (const s of MEMORY_OF)
    if (rootPids[s])
      memory[`svc-${s}`]['at rest'] = Math.round(
        quantile(
          atRest.map((x) => x[s].rssKiB),
          0.5,
        ) / 1024,
      );

  const say = (line) => console.error(`desk-bench ${opts.label}: ${line}`);
  say(`at rest: ${JSON.stringify(memory)}`);
  const tag = crypto.randomBytes(3).toString('hex');
  const total = opts.wave * 10;
  const testers = [];
  for (let i = 0; i < total; i += 8)
    testers.push(...(await Promise.all(Array.from({ length: Math.min(8, total - i) }, (_, j) => makeTester(i + j, tag)))));
  say(`${testers.length} TEST testers registered; verifying them`);
  const ctx = await gates.makeContext({ log: () => {}, shareSessions: true });
  const approved = await gates.approvePending(ctx, null, { userIds: testers.map((t) => t.who.userId) });
  const refusedKyc = approved.filter((r) => !r.ok);
  if (refusedKyc.length) throw new Error(`TEST verification refused: ${JSON.stringify(refusedKyc.slice(0, 3))}`);
  for (let i = 0; i < total; i += 8) await Promise.all(testers.slice(i, i + 8).map((t) => readyTester(t, v.chainId)));
  const best = (await venue('/best-prices', { symbol: SYMBOL })).value;
  const mid = Math.round((Number(best.bid) + Number(best.ask)) / 2);
  if (!Number.isFinite(mid) || best.bid === null || best.ask === null)
    throw new Error(`the TEST venue's ${SYMBOL} book has no two sides: ${JSON.stringify(best)}`);
  const price = String(Math.floor(mid * 0.98));

  say(`testers ready; ${SYMBOL} mid ${mid}, resting buys at ${price}`);
  const orders = [];
  let profile = null;
  const readIdentityRequests = (fromOffset, cycles) => {
    const log = path.join(STATE, 'logs', 'identity.log');
    try {
      const fd = fs.openSync(log, 'r');
      const size = fs.fstatSync(fd).size;
      const buf = Buffer.alloc(Math.max(0, size - fromOffset));
      fs.readSync(fd, buf, 0, buf.length, fromOffset);
      fs.closeSync(fd);
      return requestsByPath(buf.toString('utf8'), Math.max(1, cycles));
    } catch {
      return [];
    }
  };
  const identityLogSize = () => {
    const log = path.join(STATE, 'logs', 'identity.log');
    return fs.existsSync(log) ? fs.statSync(log).size : 0;
  };

  for (const [load, n] of [
    ['1x', opts.wave],
    ['10x', total],
  ]) {
    const idLogFrom = opts.identityProfile && load === '1x' ? identityLogSize() : null;
    const load_ = () => orderLoad(testers.slice(0, n), { seconds: opts.seconds, paceMs: opts.paceMs, price, tag: `${tag}-${load}` });
    const w = await watched(rootPids, async () => {
      if (!opts.profile || load !== '10x') return load_();
      const { result, profile: cpu } = await profiled(rootPids.trade, load_);
      fs.mkdirSync(path.dirname(opts.profile), { recursive: true });
      fs.writeFileSync(opts.profile, JSON.stringify(cpu));
      profile = { load, ...profileSummary(cpu, { cycles: Math.max(1, result.cycles) }) };
      return result;
    });
    const cyclesOk = Math.max(1, w.result.cycles);
    orders.push({
      load,
      testers: n,
      ...w.result,
      cpuPerCycleMs: Object.fromEntries(Object.entries(w.cpuMs).map(([k, ms]) => [k, Math.round((ms / cyclesOk) * 10) / 10])),
      machine: w.machine,
      ...(idLogFrom !== null ? { identityRequests: readIdentityRequests(idLogFrom, cyclesOk) } : {}),
    });
    for (const s of MEMORY_OF) if (rootPids[s]) memory[`svc-${s}`][`orders ${load}`] = w.peakMiB[s];
    say(`orders ${load}: ${JSON.stringify(orders.at(-1))}`);
  }

  let identityProfile = null;
  let identityIdleProfile = null;
  let identity1xProfile = null;
  if (opts.identityProfile) {
    if (!rootPids.identity) throw new Error('--identity-profile: the stack runs no identity');
    const logFrom = identityLogSize();
    const { result, profile: cpu } = await profiled(rootPids.identity, () =>
      orderLoad(testers, { seconds: opts.seconds, paceMs: opts.paceMs, price, tag: `${tag}-identity-profile` }),
    );
    const requests = readIdentityRequests(logFrom, result.cycles);
    fs.mkdirSync(path.dirname(opts.identityProfile), { recursive: true });
    fs.writeFileSync(opts.identityProfile, JSON.stringify(cpu));
    identityProfile = { load: '10x', ...profileSummary(cpu, { cycles: Math.max(1, result.cycles) }), requests };
    say(`svc-identity profile: ${JSON.stringify(identityProfile)}`);
    const logFrom1x = identityLogSize();
    const prof1x = await watched(rootPids, () =>
      profiled(rootPids.identity, () =>
        orderLoad(testers.slice(0, opts.wave), { seconds: opts.seconds, paceMs: opts.paceMs, price, tag: `${tag}-identity-1x` }),
      ),
    );
    const cycles1x = Math.max(1, prof1x.result.result.cycles);
    fs.writeFileSync(opts.identityProfile.replace(/(\.cpuprofile)?$/, '-1x.cpuprofile'), JSON.stringify(prof1x.result.profile));
    identity1xProfile = {
      load: '1x',
      cpuPerCycleMs: Math.round(((prof1x.cpuMs.identity ?? 0) / cycles1x) * 10) / 10,
      ...profileSummary(prof1x.result.profile, { cycles: cycles1x }),
      requests: readIdentityRequests(logFrom1x, cycles1x),
    };
    say(`svc-identity 1x profile: ${JSON.stringify(identity1xProfile)}`);
    const idle = await profiled(rootPids.identity, () => new Promise((r) => setTimeout(r, opts.seconds * 1000)));
    fs.writeFileSync(opts.identityProfile.replace(/(\.cpuprofile)?$/, '-idle.cpuprofile'), JSON.stringify(idle.profile));
    identityIdleProfile = { load: `${opts.seconds} s with no orders`, ...profileSummary(idle.profile, { cycles: opts.seconds }) };
  }
  const ceilings = Object.keys(opts.maxCpu).length ? { max: opts.maxCpu, over: overCeilings(orders, opts.maxCpu) } : null;

  const market = SYMBOL;
  const live = [];
  let liveProfile = null;
  for (const count of opts.subscribers) {
    const run = () => liveLoad(count, { moves: opts.moves, market, mid });
    const w = await watched(rootPids, async () => {
      if (!opts.profile || count !== Math.max(...opts.subscribers)) return run();
      const { result, profile: cpu } = await profiled(rootPids.trade, run);
      fs.writeFileSync(opts.profile.replace(/(\.cpuprofile)?$/, '-live.cpuprofile'), JSON.stringify(cpu));
      liveProfile = { load: `${count} subscribers, no orders`, ...profileSummary(cpu, { cycles: 1 }) };
      return result;
    });
    live.push({
      ...w.result,
      cpuPercent: Object.fromEntries(Object.entries(w.cpuMs).map(([k, ms]) => [k, Math.round((ms / w.wallMs) * 1000) / 10])),
    });
    for (const s of MEMORY_OF) if (rootPids[s]) memory[`svc-${s}`][`${count} subscribers`] = w.peakMiB[s];
    say(`${count} subscribers: ${JSON.stringify(live.at(-1))}`);
    if (w.result.connected < count)
      notes.push(`${count} subscribers: ${w.result.connected} connected; refused: ${JSON.stringify(w.result.refused)}`);
    if (w.result.missed)
      notes.push(`${count} subscribers: ${w.result.missed} subscriber-moves never showed within 5 s (not counted in the delay).`);
  }

  const commit = process.env.GITHUB_SHA ?? null;
  const report = {
    label: opts.label,
    at: new Date().toISOString(),
    commit,
    stack: `LOCAL TEST stack in ${STATE}, profile ${process.env.LOCAL_STACK_PROFILE ?? 'all'}, custody ${process.env.LOCAL_STACK_CUSTODY_LAYER ?? 'default'}, venue ${process.env.LOCAL_STACK_USER_VENUE ?? 'unset'} (TEST venue simulator), ${opts.seconds} s per order load, each tester once every ${opts.paceMs} ms`,
    orders,
    live,
    memory,
    profile,
    liveProfile,
    identityProfile,
    identity1xProfile,
    identityIdleProfile,
    ceilings,
    bar: barMisses(
      orders.find((o) => o.load === '10x'),
      opts,
    ),
    notes,
  };
  const md = markdown(report);
  process.stdout.write(md);
  if (opts.json) {
    fs.mkdirSync(path.dirname(opts.json), { recursive: true });
    fs.writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (opts.md) fs.appendFileSync(opts.md, `${md}\n`);
  for (const t of testers) t.agent.destroy();
  venueAgent.destroy();
  if (report.bar.length) console.error(`desk-bench ${opts.label}: the 10x bar is missed: ${report.bar.join('; ')}`);
  if (ceilings?.over.length) console.error(`desk-bench ${opts.label}: over its ceiling: ${JSON.stringify(ceilings.over)}`);
  return opts.bar && (report.bar.length || ceilings?.over.length) ? 3 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.error) {
    console.error(`desk-bench: ${opts.error}`);
    process.exit(2);
  }
  process.on('beforeExit', () => {
    console.error('desk-bench: stopped before its report (an awaited call never answered)');
    process.exit(1);
  });
  main(opts).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`desk-bench: ${error.stack ?? error}`);
      process.exit(1);
    },
  );
}
