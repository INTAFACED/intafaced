import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { STACK_PORTS } from './local-test-facts.mjs';
import { TICK_MS } from './service-reach.mjs';

export const REACH_ATTACHMENT = 'journey-reach';
const REACH_VERSION = 2;
export const POSITIONS_SUFFIX = '.positions.json';

export const INCOMPLETE = {
  popup: 'the app opened a page by itself that asked the customer app for something before its coverage started',
  closed: 'a page closed before its coverage was read',
  detached: 'a page lost its coverage session before it was read',
  noStart: 'coverage could not start on a page',
  noRead: "a page's coverage could not be read",
  notBuilt: 'a customer script ran that the build on disk does not hold',
  otherBuild: 'a customer script ran whose length differs from the build on disk (another build served)',
  badMap: "a customer script's position map could not be read",
  otherDist: 'the stack serves the customer app from another folder (a customer-dist override), not the build on disk here',
};

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'WS']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const SERVICE = /^[a-z][a-z0-9-]{0,39}$/;
const BUILT_SCRIPT = /^\/assets\/[A-Za-z0-9._-]{1,120}\.js$/;
const REPO_SOURCE = /^(apps|packages|services)\/[A-Za-z0-9._@/-]{1,300}$/;

export function routeTable(root) {
  try {
    const text = readFileSync(path.join(root, 'services/svc-edge/src/routes.ts'), 'utf8');
    return [...new Set([...text.matchAll(/prefix:\s*'(\/api\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)'/g)].map((m) => m[1]))].sort(
      (a, b) => b.length - a.length,
    );
  } catch {
    return [];
  }
}

export const routeOf = (routes, pathname) => {
  const p = String(pathname ?? '');
  return routes.find((r) => p === r || p.startsWith(`${r}/`)) ?? null;
};

const method = (m) => {
  const u = String(m ?? 'GET').toUpperCase();
  return METHODS.has(u) ? u : 'OTHER';
};

export function requestKey(routes, url, m = 'GET') {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (!/^(https?|wss?):$/.test(u.protocol) || !LOOPBACK.has(u.hostname)) return null;
  const port = u.port || (/^(https|wss):$/.test(u.protocol) ? '443' : '80');
  if (!/^\d{1,5}$/.test(port)) return null;
  const r = routeOf(routes, u.pathname);
  return `${port} ${/^wss?:$/.test(u.protocol) ? 'WS' : method(m)}${r ? ` ${r}` : ''}`;
}

const B64_VAL = new Map([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));

export function decodeMappings(mappings) {
  const lines = [];
  let src = 0;
  let srcLine = 0;
  for (const lineText of String(mappings ?? '').split(';')) {
    const segs = [];
    let genCol = 0;
    for (const seg of lineText.split(',')) {
      if (!seg) continue;
      const vals = [];
      let shift = 0;
      let value = 0;
      for (const c of seg) {
        const d = B64_VAL.get(c);
        if (d === undefined) throw new Error('bad base64 VLQ digit');
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          vals.push(value & 1 ? -(value >>> 1) : value >>> 1);
          shift = 0;
          value = 0;
        }
      }
      genCol += vals[0];
      if (vals.length >= 4) {
        src += vals[1];
        srcLine += vals[2];
        segs.push([genCol, src, srcLine]);
      }
    }
    segs.sort((a, b) => a[0] - b[0]);
    lines.push(segs);
  }
  return lines;
}

function repoSource(root, mapFile, source, sourceRoot = '') {
  const abs = path.resolve(path.dirname(mapFile), sourceRoot || '', String(source).replace(/^[a-z]+:\/\/\/?/i, ''));
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel.split('/').includes('node_modules') || !REPO_SOURCE.test(rel)) return null;
  return rel;
}

export function reduceMaps(root, distDir) {
  let reduced = 0;
  let dropped = 0;
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.map')) {
        try {
          if (!e.name.endsWith('.js.map')) throw new Error('not a script map');
          const map = JSON.parse(readFileSync(full, 'utf8'));
          const out = {
            v: 1,
            sources: (map.sources ?? []).map((s) => repoSource(root, full, s, map.sourceRoot)),
            lines: decodeMappings(map.mappings),
          };
          writeFileSync(full.replace(/\.map$/, POSITIONS_SUFFIX), JSON.stringify(out));
          reduced++;
        } catch {
          dropped++;
        } finally {
          rmSync(full, { force: true });
        }
      }
    }
  };
  if (existsSync(distDir)) walk(distDir);
  return { reduced, dropped };
}

export function loadScript({ distDir, scriptPath }) {
  if (!BUILT_SCRIPT.test(scriptPath)) return { error: 'notBuilt' };
  const file = path.join(distDir, scriptPath.replace(/^\/+/, ''));
  if (!path.resolve(file).startsWith(path.resolve(distDir) + path.sep) || !existsSync(file)) return { error: 'notBuilt' };
  const posFile = `${file}${POSITIONS_SUFFIX}`;
  if (!existsSync(posFile)) return { noMap: true };
  try {
    const text = readFileSync(file, 'utf8');
    const pos = JSON.parse(readFileSync(posFile, 'utf8'));
    if (pos.v !== 1 || !Array.isArray(pos.lines) || !Array.isArray(pos.sources)) throw new Error('shape');
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
    const sources = pos.sources.map((s) => (typeof s === 'string' && REPO_SOURCE.test(s) ? s : null));
    return { text, starts, lines: pos.lines, sources };
  } catch {
    return { error: 'badMap' };
  }
}

const lineOf = (script, offset) => {
  let lo = 0;
  let hi = script.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (script.starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

const segAt = (segs, col) => {
  let lo = -1;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid][0] <= col) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

export function originalAt(script, offset) {
  const line = lineOf(script, offset);
  const segs = script.lines[line] ?? [];
  const i = segAt(segs, offset - script.starts[line]);
  if (i < 0) return null;
  const source = script.sources[segs[i][1]];
  return source ? { source, line: segs[i][2] + 1 } : null;
}

export function spanSources(script, start, end) {
  const out = {};
  const note = (seg) => {
    const source = script.sources[seg[1]];
    if (!source) return;
    const l = seg[2] + 1;
    const r = out[source];
    if (!r) out[source] = [l, l];
    else {
      if (l < r[0]) r[0] = l;
      if (l > r[1]) r[1] = l;
    }
  };
  const last = Math.max(start, end - 1);
  const first = lineOf(script, start);
  const final = lineOf(script, last);
  for (let g = first; g <= final; g++) {
    const segs = script.lines[g] ?? [];
    const to = g === final ? last - script.starts[g] : Infinity;
    let i = g === first ? Math.max(0, segAt(segs, start - script.starts[g])) : 0;
    for (; i < segs.length && segs[i][0] <= to; i++) note(segs[i]);
  }
  return out;
}

export function executedRanges(script, functions) {
  const out = {};
  let loaded = false;
  for (const f of functions ?? []) {
    const r = f.ranges?.[0];
    if (!r || !(r.count > 0)) continue;
    if (r.startOffset === 0 && !f.functionName) {
      loaded = true;
      continue;
    }
    for (const [source, range] of Object.entries(spanSources(script, r.startOffset, r.endOffset))) (out[source] ??= []).push(range);
  }
  return { sources: out, loaded };
}

export function mergeRanges(ranges) {
  const s = [...ranges].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  for (const [a, b] of s) {
    const last = out.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function busLogs(root) {
  try {
    const t = readFileSync(path.join(root, 'packages/events/src/jetstream-bus.ts'), 'utf8');
    return /export const BUS_DELIVERED = 'bus\.delivered'/.test(t) && /\n\s*announceDelivered\(def\.subject/.test(t);
  } catch {
    return false;
  }
}

export function makeLogReader(logsDir) {
  const tail = makeTail(logsDir, '.log');
  return {
    read() {
      const out = [];
      for (const [service, line] of tail.read()) {
        let o = null;
        if (line.startsWith('{'))
          try {
            o = JSON.parse(line);
          } catch {
            o = null;
          }
        const req = o?.msg === 'incoming request' && o.req && typeof o.req === 'object' ? o.req : null;
        out.push({
          service,
          time: Number.isFinite(o?.time) ? o.time : null,
          served: !!req,
          method: typeof req?.method === 'string' ? req.method : null,
          path: typeof req?.url === 'string' ? req.url : null,
        });
      }
      return out;
    },
  };
}

function makeTail(dir, suffix, { startAt = (file) => statSync(file).size } = {}) {
  const at = new Map();
  const rest = new Map();
  const list = () => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith(suffix) && SERVICE.test(f.slice(0, -suffix.length)));
    } catch {
      return [];
    }
  };
  for (const f of list()) {
    try {
      at.set(f, startAt(path.join(dir, f)));
    } catch {
    }
  }
  return {
    names: () => list().map((f) => f.slice(0, -suffix.length)),
    read() {
      const out = [];
      for (const f of list()) {
        const file = path.join(dir, f);
        let size;
        try {
          size = statSync(file).size;
        } catch {
          continue;
        }
        let from = at.get(f) ?? 0;
        if (size < from) {
          from = 0;
          rest.delete(f);
        }
        if (size === from) continue;
        const buf = Buffer.alloc(Math.min(size - from, 64 * 2 ** 20));
        let fd;
        let got = 0;
        try {
          fd = openSync(file, 'r');
          got = readSync(fd, buf, 0, buf.length, from);
        } catch {
          continue;
        } finally {
          if (fd !== undefined) closeSync(fd);
        }
        if (!got) continue;
        at.set(f, from + got);
        const data = Buffer.concat([rest.get(f) ?? Buffer.alloc(0), buf.subarray(0, got)]);
        const end = data.lastIndexOf(10);
        rest.set(f, data.subarray(end + 1));
        const lines = end < 0 ? [] : data.subarray(0, end).toString('utf8').split('\n');
        const service = f.slice(0, -suffix.length);
        for (const line of lines) if (line.trim()) out.push([service, line]);
      }
      return out;
    },
  };
}

const SERVICE_SOURCE = /^services\/svc-[a-z0-9-]+\/src\/[A-Za-z0-9._@/-]{1,300}\.ts$/;

export function lastStart(file) {
  const START = /\{"pid":\d+,"start":/g;
  const step = 2 ** 20;
  const size = statSync(file).size;
  const fd = openSync(file, 'r');
  try {
    for (let end = size; end > 0; end -= step) {
      const from = Math.max(0, end - step);
      const buf = Buffer.alloc(Math.min(size, end + 64) - from);
      const text = buf.subarray(0, readSync(fd, buf, 0, buf.length, from)).toString('latin1');
      let last = -1;
      for (const m of text.matchAll(START))
        if (m.index === 0 ? from === 0 || isLineStart(fd, from) : text[m.index - 1] === '\n') last = m.index;
      if (last >= 0) return from + last;
    }
    return 0;
  } finally {
    closeSync(fd);
  }
}

function isLineStart(fd, at) {
  const b = Buffer.alloc(1);
  return readSync(fd, b, 0, 1, at - 1) === 1 && b[0] === 10;
}

export function makeCodeReader(dir) {
  const tail = makeTail(dir, '.jsonl', { startAt: lastStart });
  const state = new Map();
  const num = (x) => (Number.isFinite(x) ? x : null);
  const take = (lines, out) => {
    for (const [service, line] of lines) {
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const pid = Number.isSafeInteger(o?.pid) ? o.pid : null;
      const st = state.get(service);
      if (num(o?.start) !== null) {
        if (st && st.pid !== pid && !st.ended) out?.push({ service, gap: true, from: st.upTo, to: o.start });
        state.set(service, { pid, ended: false, upTo: o.start });
      } else if (num(o?.end) !== null) {
        if (st && st.pid === pid) st.ended = true;
      } else if (num(o?.from) !== null && num(o?.to) !== null) {
        const files = (Array.isArray(o.files) ? o.files : []).filter((f) => typeof f === 'string' && SERVICE_SOURCE.test(f));
        if (st && st.pid === pid) st.upTo = Math.max(st.upTo, o.to);
        else if (!st) state.set(service, { pid, ended: false, upTo: o.to });
        if (files.length) out?.push({ service, from: o.from, to: o.to, files });
      }
    }
  };
  take(tail.read(), null);
  return {
    read() {
      const out = [];
      take(tail.read(), out);
      return out;
    },
    lag: (t) => [...state].filter(([, st]) => !st.ended && st.upTo < t).map(([name]) => name),
    lost(t) {
      const out = [];
      for (const [service, st] of state)
        if (!st.ended && st.upTo < t) {
          out.push({ service, gap: true, from: st.upTo, to: t });
          st.upTo = t;
        }
      return out;
    },
    services: () => [...new Set([...state.keys(), ...tail.names()])].sort(),
  };
}

export async function settleCode(reader, recorder, { now = Date.now(), waitMs = 2 * TICK_MS + 200, stepMs = 50 } = {}) {
  try {
    const until = Date.now() + waitMs;
    recorder.code(reader.read());
    while (reader.lag(now).length && Date.now() < until) {
      await new Promise((r) => setTimeout(r, stepMs));
      recorder.code(reader.read());
    }
    recorder.code(reader.lost(now));
  } catch {
  }
}

export function makeRecorder({
  root,
  customerPort = String(STACK_PORTS.customer),
  distDir,
  routes = routeTable(root),
  bus = busLogs(root),
  codeServices = null,
}) {
  const scripts = new Map();
  const tabled = new Set();
  const noMapSeen = new Set();
  const timeline = [];
  const sent = new Map();
  const pending = new Map();
  const withAfterAll = new Set();
  const slot = (file) => {
    if (!pending.has(file))
      pending.set(file, {
        http: new Set(),
        served: new Set(),
        active: new Set(),
        chunks: new Set(),
        code: new Set(),
        codeGap: new Set(),
        ranges: new Map(),
        incomplete: new Set(),
        table: {},
        nomap: new Set(),
        after: false,
      });
    return pending.get(file);
  };
  const seen = (file) => {
    if (!sent.has(file))
      sent.set(file, {
        http: new Set(),
        served: new Set(),
        active: new Set(),
        chunks: new Set(),
        code: new Set(),
        codeGap: new Set(),
        ranges: new Map(),
      });
    return sent.get(file);
  };
  const add = (file, kind, key) => {
    if (!seen(file)[kind].has(key)) slot(file)[kind].add(key);
  };
  const entryAt = (t) => {
    let lo = -1;
    let hi = timeline.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (timeline[mid][0] <= t) lo = mid;
      else hi = mid - 1;
    }
    return timeline.length ? Math.max(lo, 0) : -1;
  };
  const fileAt = (t) => timeline[entryAt(t)]?.[1] ?? null;
  const filesIn = (from, to) => {
    const out = new Set();
    const first = entryAt(from);
    if (first < 0) return out;
    out.add(timeline[first][1]);
    for (let i = first + 1; i < timeline.length && timeline[i][0] <= to; i++) out.add(timeline[i][1]);
    return out;
  };
  return {
    request(file, url, m) {
      const k = requestKey(routes, url, m);
      if (k) add(file, 'http', k);
    },
    servesCustomer(url) {
      try {
        const u = new URL(String(url));
        return u.port === String(customerPort) && LOOPBACK.has(u.hostname);
      } catch {
        return false;
      }
    },
    incomplete(file, code) {
      slot(file).incomplete.add(Object.hasOwn(INCOMPLETE, code) ? code : 'noRead');
    },
    enter(file, time = Date.now()) {
      const t = Math.max(time, timeline.at(-1)?.[0] ?? -Infinity);
      if (timeline.at(-1)?.[1] !== file) timeline.push([t, file]);
    },
    served(lines, now) {
      for (const l of lines ?? []) {
        if (!SERVICE.test(String(l?.service))) continue;
        const file = l.time === null ? now : fileAt(l.time);
        if (!file) continue;
        add(file, 'active', l.service);
        if (l.served) {
          const r = l.path === null ? null : routeOf(routes, String(l.path).split('?')[0]);
          add(file, 'served', `${l.service} ${method(l.method)}${r ? ` ${r}` : ''}`);
        }
      }
    },
    code(events) {
      for (const e of events ?? []) {
        if (!SERVICE.test(String(e?.service)) || !Number.isFinite(e.from) || !Number.isFinite(e.to)) continue;
        for (const file of filesIn(e.from, e.to)) {
          if (e.gap) add(file, 'codeGap', e.service);
          else for (const f of e.files ?? []) if (SERVICE_SOURCE.test(String(f))) add(file, 'code', f);
        }
      }
    },
    coverage(file, entries) {
      for (const e of entries ?? []) {
        let u;
        try {
          u = new URL(e.url);
        } catch {
          continue;
        }
        if (u.port !== String(customerPort) || !LOOPBACK.has(u.hostname) || !u.pathname.endsWith('.js')) continue;
        if (!(e.functions ?? []).some((f) => f.ranges?.[0]?.count > 0)) continue;
        const p = slot(file);
        if (!distDir) {
          p.incomplete.add('otherDist');
          continue;
        }
        if (!BUILT_SCRIPT.test(u.pathname)) {
          p.incomplete.add('notBuilt');
          continue;
        }
        if (!scripts.has(u.pathname)) scripts.set(u.pathname, loadScript({ distDir, scriptPath: u.pathname }));
        const s = scripts.get(u.pathname);
        if (s.noMap) {
          if (!noMapSeen.has(u.pathname)) {
            noMapSeen.add(u.pathname);
            p.nomap.add(u.pathname);
          }
          continue;
        }
        if (s.error) {
          p.incomplete.add(s.error);
          continue;
        }
        const top = (e.functions ?? []).find((f) => f.ranges?.[0]?.startOffset === 0 && !f.functionName);
        if (top && top.ranges[0].endOffset !== s.text.length) {
          p.incomplete.add('otherBuild');
          continue;
        }
        if (!tabled.has(u.pathname)) {
          tabled.add(u.pathname);
          p.table[u.pathname] = [...new Set(s.sources.filter(Boolean))].sort();
        }
        const { sources, loaded } = executedRanges(s, e.functions);
        if (loaded) add(file, 'chunks', u.pathname);
        for (const [src, rs] of Object.entries(sources)) {
          if (!p.ranges.has(src)) p.ranges.set(src, []);
          p.ranges.get(src).push(...rs);
        }
      }
    },
    afterAll(file) {
      slot(file).after = true;
    },
    declaresAfterAll(file) {
      withAfterAll.add(file);
    },
    files: () => [...pending.keys()],
    take(file) {
      const p = pending.get(file);
      pending.delete(file);
      if (!p) return null;
      const s = seen(file);
      const sources = {};
      for (const [src, rs] of p.ranges) {
        const sentHere = s.ranges.get(src) ?? new Set();
        const fresh = mergeRanges(rs).filter(([a, b]) => !sentHere.has(`${a}-${b}`));
        if (!fresh.length) continue;
        for (const [a, b] of fresh) sentHere.add(`${a}-${b}`);
        s.ranges.set(src, sentHere);
        sources[src] = fresh;
      }
      for (const kind of ['http', 'served', 'active', 'chunks', 'code', 'codeGap']) for (const k of p[kind]) s[kind].add(k);
      const recording = codeServices
        ? codeServices()
            .filter((n) => SERVICE.test(String(n)))
            .sort()
        : [];
      const record = {
        v: REACH_VERSION,
        file: path.basename(String(file)).replace(/[^A-Za-z0-9._-]/g, '_'),
        http: [...p.http].sort(),
        served: [...p.served].sort(),
        active: [...p.active].sort(),
        chunks: [...p.chunks].sort(),
        sources,
        table: p.table,
        nomap: [...p.nomap].sort(),
        incomplete: [...p.incomplete].sort(),
        ...(p.after ? { afterAll: true } : {}),
        ...(withAfterAll.has(file) && !p.after ? { afterAllDue: true } : {}),
        ...(bus ? { bus: true } : {}),
        ...(recording.length ? { codeServices: recording, code: [...p.code].sort(), codeGap: [...p.codeGap].sort() } : {}),
      };
      const empty =
        !record.http.length &&
        !record.served.length &&
        !record.active.length &&
        !record.chunks.length &&
        !p.code.size &&
        !p.codeGap.size &&
        !Object.keys(sources).length &&
        !Object.keys(p.table).length &&
        !record.nomap.length;
      return empty && !record.incomplete.length && !p.after ? null : record;
    },
  };
}
