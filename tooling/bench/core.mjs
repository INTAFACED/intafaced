import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';

const HEAVY_LOAD_PER_CPU = 0.75;
const HEAVY_OTHER_CPU_SHARE = 0.25;
const NOISY_SHARE = 0.5;
const COMPETING_PROCESS = /^(node|node-MainThread|vite|pnpm|cargo|rustc|esbuild|tsx|vitest|chrome|chromium|python3)/;
const CLK_TCK = 100;

export function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function percentile(values, p) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const rank = Math.min(xs.length - 1, Math.max(0, Math.ceil((p / 100) * xs.length) - 1));
  return xs[rank];
}

export function median(values) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

export function summarizeSeries(values, digits = 2) {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return { n: 0, median: null, p95: null, p99: null, min: null, max: null };
  return {
    n: xs.length,
    median: round(median(xs), digits),
    p95: round(percentile(xs, 95), digits),
    p99: round(percentile(xs, 99), digits),
    min: round(xs[0], digits),
    max: round(xs[xs.length - 1], digits),
  };
}

function middleOf(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 1 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}

export function bootstrapMedianDifference(a, b, iterations = 2_000) {
  let seed = 0x5eed;
  const nextRand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const resample = (xs) => middleOf(Array.from(xs, () => xs[Math.floor(nextRand() * xs.length)]));
  const diffs = Array.from({ length: iterations }, () => resample(b) - resample(a)).sort((x, y) => x - y);
  const lo = Math.max(0, Math.floor(iterations * 0.025) - 1);
  const hi = Math.min(iterations - 1, Math.floor(iterations * 0.975) - 1);
  return [diffs[lo], diffs[hi]];
}

function readLoad1() {
  try {
    if (process.platform === 'linux') {
      const value = Number(fs.readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/)[0]);
      return Number.isFinite(value) ? value : null;
    }
    const [load] = os.loadavg();
    return Number.isFinite(load) ? load : null;
  } catch {
    return null;
  }
}

function readCompetingCpuSeconds() {
  if (process.platform !== 'linux') return null;
  try {
    const selfPid = process.pid;
    const parents = new Map();
    const cpu = new Map();
    for (const entry of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      let stat = '';
      try {
        stat = fs.readFileSync(`/proc/${entry}/stat`, 'utf8');
      } catch {
        continue;
      }
      const open = stat.indexOf(' (');
      const close = stat.lastIndexOf(') ');
      if (open < 0 || close < 0) continue;
      const fields = stat.slice(close + 2).split(' ');
      const pid = Number(entry);
      parents.set(pid, Number(fields[1]));
      const comm = stat.slice(open + 2, close);
      if (COMPETING_PROCESS.test(comm)) {
        const ticks = Number(fields[11]) + Number(fields[12]);
        if (Number.isFinite(ticks)) {
          cpu.set(pid, { key: `${pid}:${fields[19]}`, seconds: ticks / CLK_TCK });
        }
      }
    }
    const isOurs = (pid) => {
      for (let at = pid; at !== undefined && at > 1; at = parents.get(at)) {
        if (at === selfPid) return true;
      }
      return false;
    };
    const out = new Map();
    for (const [pid, item] of cpu) {
      if (!isOurs(pid)) out.set(item.key, item.seconds);
    }
    return out;
  } catch {
    return null;
  }
}

function competingBetween(before, after) {
  let total = 0;
  for (const [key, seconds] of after) {
    const delta = seconds - (before.get(key) ?? 0);
    if (delta > 0) total += delta;
  }
  return total;
}

export function watchMachine(sampleMs = 5_000) {
  const startedAt = performance.now();
  const cpus = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
  const loads = [];
  let previous = readCompetingCpuSeconds();
  let competingSeconds = previous === null ? null : 0;

  const sample = () => {
    const load = readLoad1();
    if (load !== null) loads.push(load);
    if (previous === null || competingSeconds === null) return;
    const next = readCompetingCpuSeconds();
    if (next === null) {
      competingSeconds = null;
      return;
    }
    competingSeconds += competingBetween(previous, next);
    previous = next;
  };

  sample();
  const timer = setInterval(sample, sampleMs);
  timer.unref?.();

  return function stopWatch() {
    clearInterval(timer);
    sample();
    const elapsedSec = (performance.now() - startedAt) / 1_000;
    return {
      cpus,
      load1: loads.length ? round(Math.max(...loads), 2) : null,
      otherCpuCores: competingSeconds !== null && elapsedSec > 0 ? round(competingSeconds / elapsedSec, 2) : null,
      seconds: round(elapsedSec, 2),
    };
  };
}

export function loadWarnings(side, runs, cpus) {
  if (!Number.isFinite(cpus) || cpus <= 0) return [];
  const loaded = runs.filter((run) => {
    const m = run?.machine;
    if (!m) return false;
    if (m.otherCpuCores === null || m.otherCpuCores === undefined) {
      return (m.load1 ?? 0) >= cpus * HEAVY_LOAD_PER_CPU;
    }
    return m.otherCpuCores >= cpus * HEAVY_OTHER_CPU_SHARE;
  });
  if (loaded.length === 0) return [];
  const worstLoad = Math.max(...loaded.map((r) => r.machine.load1 ?? 0));
  const worstOther = Math.max(...loaded.map((r) => r.machine.otherCpuCores ?? 0));
  return [
    `${side} ran under contention in ${loaded.length}/${runs.length} rounds (load1 up to ${worstLoad} on ${cpus} CPUs, competing processes up to ${worstOther} cores); trust only alternating A/B deltas above A/A noise`,
  ];
}

export async function runAbRounds(options) {
  const { rounds, outDir, runSide, save, onLog } = options;
  const runs = [[], []];
  const persisted = [0, 0];
  const order = [];

  const saveSide = async (side) => {
    const result = await save(side, runs[side]);
    persisted[side] = runs[side].length;
    return result;
  };

  const saved = [await saveSide(0), await saveSide(1)];
  try {
    for (let roundIndex = 0; roundIndex < rounds; roundIndex += 1) {
      const pair = roundIndex % 2 === 0 ? [0, 1] : [1, 0];
      for (const side of pair) {
        const label = side === 0 ? 'A' : 'B';
        order.push(label);
        onLog?.(`round ${roundIndex + 1}/${rounds}: ${label}`);
        runs[side].push(await runSide(side, roundIndex));
        saved[side] = await saveSide(side);
      }
    }
  } catch (error) {
    onLog?.(`ab stopped early; ${outDir} keeps ${persisted[0]} A and ${persisted[1]} B runs`);
    throw error;
  }
  return { saved, runs, order };
}

function defaultFloorFor(metric) {
  if (metric.endsWith('Ms')) return 2;
  if (metric.endsWith('Bytes')) return 64;
  return 0;
}

function ceilSignificant(value) {
  if (value <= 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  return round(Math.ceil(value / step) * step, 6);
}

export function noiseOfSeries(pairs, platform = process.platform) {
  const found = new Map();
  for (const [a, b] of pairs) {
    for (const [metric, x] of a) {
      const y = b.get(metric);
      if (!y || x.length === 0 || y.length === 0) continue;
      const mx = median(x);
      const my = median(y);
      const [lo, hi] = x.length > 1 && y.length > 1 ? bootstrapMedianDifference(x, y) : [my - mx, my - mx];
      const entry = found.get(metric) ?? { medians: [], halfWidth: 0, aaDiff: 0 };
      entry.medians.push(median([...x, ...y]));
      entry.halfWidth = Math.max(entry.halfWidth, (hi - lo) / 2);
      entry.aaDiff = Math.max(entry.aaDiff, Math.abs(my - mx));
      found.set(metric, entry);
    }
  }
  const rows = [...found.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([metric, entry]) => {
      const mid = median(entry.medians);
      const floor = ceilSignificant(Math.max(entry.halfWidth / 2, entry.aaDiff));
      const gate = entry.halfWidth <= Math.abs(mid) * NOISY_SHARE || entry.halfWidth === 0;
      return {
        metric,
        median: round(mid, 2),
        halfWidth: round(entry.halfWidth, 2),
        aaDiff: round(entry.aaDiff, 2),
        defaultFloor: defaultFloorFor(metric),
        floor,
        gate,
      };
    });
  const floors = {
    platform,
    floors: Object.fromEntries(rows.map((r) => [r.metric, { floor: r.floor, gate: r.gate }])),
  };
  const table = [
    '| metric | median | +- A/A 95% | A/A diff | calibrated floor | gate |',
    '| :-- | --: | --: | --: | --: | :-: |',
    ...rows.map((r) => `| ${r.metric} | ${r.median} | ${r.halfWidth} | ${r.aaDiff} | ${r.floor} | ${r.gate ? 'yes' : 'no'} |`),
  ].join('\n');
  return { floors, rows, table };
}

function formatRange(xs, digits = 1) {
  if (!xs.length) return '-';
  const ordered = [...xs].sort((a, b) => a - b);
  return `${round(ordered[0], digits)}..${round(ordered[ordered.length - 1], digits)}`;
}

export function compareSeries(a, b, options = {}) {
  const { header = [], thresholdPct = 5, floors = null, lowerIsBetter = true } = options;
  const lines = [
    ...header,
    '',
    '| metric | before median (range) | after median (range) | delta | 95% CI | verdict |',
    '| :-- | --: | --: | --: | --: | :-- |',
  ];
  const regressed = [];
  const improved = [];
  const noisy = [];
  let compared = 0;

  for (const metric of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(metric);
    const y = b.get(metric);
    if (!x?.length || !y?.length) {
      lines.push(`| ${metric} | ${x?.length ? round(median(x), 1) : '-'} | ${y?.length ? round(median(y), 1) : '-'} | n/a | | |`);
      continue;
    }
    compared += 1;
    const mx = median(x);
    const my = median(y);
    const cal = floors?.floors?.[metric];
    const limit = Math.max(cal?.floor ?? defaultFloorFor(metric), (Math.abs(mx) * thresholdPct) / 100);
    const repeated = x.length > 1 && y.length > 1;
    const [lo, hi] = repeated ? bootstrapMedianDifference(x, y) : [my - mx, my - mx];
    const up = lo > limit;
    const down = hi < -limit;
    const moved = lowerIsBetter ? (up ? 'worse' : down ? 'better' : '') : up ? 'better' : down ? 'worse' : '';
    const gated = repeated && (cal?.gate ?? true);
    const verdict = moved && !gated ? `${moved} (${repeated ? 'noisy' : 'single run'})` : moved || 'flat';
    if (moved && !gated) noisy.push(metric);
    else if (moved === 'worse') regressed.push(metric);
    else if (moved === 'better') improved.push(metric);
    const pct = mx === 0 ? (my === 0 ? 0 : Infinity) : ((my - mx) / Math.abs(mx)) * 100;
    const delta = Number.isFinite(pct) ? `${pct > 0 ? '+' : ''}${round(pct, 1)}%` : 'new';
    const ci = repeated ? `${round(lo, 1)} to ${round(hi, 1)}` : '-';
    lines.push(
      `| ${metric} | ${round(mx, 1)} (${formatRange(x, 1)}) | ${round(my, 1)} (${formatRange(y, 1)}) | ${delta} | ${ci} | ${verdict} |`,
    );
  }
  return { table: lines.join('\n'), regressed, improved, noisy, compared };
}

function decompressHttpBody(encodedBody, contentEncoding) {
  if (!encodedBody || encodedBody.byteLength === 0) return Buffer.alloc(0);
  const enc = contentEncoding?.trim().toLowerCase() ?? '';
  switch (enc) {
    case 'gzip':
      return zlib.gunzipSync(encodedBody);
    case 'br':
      return zlib.brotliDecompressSync(encodedBody);
    case 'deflate':
      return zlib.inflateSync(encodedBody);
    case 'zstd':
      return typeof zlib.zstdDecompressSync === 'function' ? zlib.zstdDecompressSync(encodedBody) : encodedBody;
    default:
      return encodedBody;
  }
}

export function measureHttpRequest(input) {
  const { method = 'GET', url, headers = {}, acceptEncoding = 'gzip', body, contentType = 'application/json', timeoutMs = 15_000 } = input;
  const parsedUrl = new URL(url);
  const transport = parsedUrl.protocol === 'https:' ? https : http;
  const reqBody = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  const reqHeaders = {
    'accept-encoding': acceptEncoding,
    connection: 'close',
    ...(reqBody !== undefined ? { 'content-length': String(reqBody.byteLength), 'content-type': contentType } : {}),
  };
  for (const [k, v] of Object.entries(headers)) reqHeaders[k.toLowerCase()] = v;

  return new Promise((resolve, reject) => {
    let rxBefore = 0;
    let txBefore = 0;
    const t0 = performance.now();
    const req = transport.request(parsedUrl, { method, agent: false, headers: reqHeaders, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.once('error', reject);
      res.once('end', () => {
        const elapsedMs = round(performance.now() - t0, 3);
        try {
          const encodedBody = Buffer.concat(chunks);
          const rawEncoding = res.headers['content-encoding'];
          const contentEncoding = Array.isArray(rawEncoding) ? (rawEncoding[0] ?? null) : (rawEncoding ?? null);
          const decodedBody = decompressHttpBody(encodedBody, contentEncoding);
          const socket = res.socket ?? req.socket;
          const rxWireBytes = socket ? Math.max(0, socket.bytesRead - rxBefore) : encodedBody.byteLength;
          const txWireBytes = socket ? Math.max(0, socket.bytesWritten - txBefore) : (reqBody?.byteLength ?? 0);
          resolve({
            status: res.statusCode ?? 0,
            contentEncoding,
            encodedBodyBytes: encodedBody.byteLength,
            decodedBodyBytes: decodedBody.byteLength,
            decodedBody,
            rxWireBytes,
            txWireBytes,
            totalWireBytes: rxWireBytes + txWireBytes,
            elapsedMs,
          });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('socket', (socket) => {
      rxBefore = socket.bytesRead;
      txBefore = socket.bytesWritten;
    });
    req.once('timeout', () => req.destroy(new Error(`HTTP request timed out after ${timeoutMs} ms: ${url}`)));
    req.once('error', reject);
    if (reqBody !== undefined) req.write(reqBody);
    req.end();
  });
}

export function formatChecklist(checks) {
  const rows = [
    ['1. Why not double? (limiter)', checks.limiter],
    ['2. Was it tuned? (prod flags)', checks.tuned],
    ['3. Did it break limits? (physical bounds)', checks.bounds],
    ['4. Did it error? (0 errors & valid output)', checks.errors],
    ['5. Does it reproduce? (alternating rounds & noise)', checks.reproducibility],
    ['6. Does it matter? (end-to-end relevance)', checks.relevance],
    ['7. Did it even happen? (work inside timed region)', checks.workHappened],
  ];
  return ['| /benchmark-checklist question | evidence |', '| :-- | :-- |', ...rows.map(([q, ev]) => `| ${q} | ${ev} |`)].join('\n');
}

function brotliSize(buf) {
  return zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
}

function gzipSize(buf) {
  return zlib.gzipSync(buf, { level: 9 }).length;
}

function walkStaticAssets(distDir, entryUrls) {
  const queue = [...entryUrls];
  const seen = new Set();
  while (queue.length > 0) {
    const urlPath = queue.shift();
    if (!urlPath || seen.has(urlPath)) continue;
    const diskPath = path.join(distDir, urlPath.replace(/^\/+/, ''));
    if (!fs.existsSync(diskPath) || !fs.statSync(diskPath).isFile()) continue;
    seen.add(urlPath);
    if (urlPath.endsWith('.js') || urlPath.endsWith('.mjs')) {
      const text = fs.readFileSync(diskPath, 'utf8');
      for (const m of text.matchAll(/(?:\bimport|\bfrom)\s*["']([^"']+\.m?js)["']/g)) {
        queue.push(path.posix.join(path.posix.dirname(urlPath), m[1]));
      }
      if (text.includes('__vite__mapDeps') && urlPath.includes('futures')) {
        for (const m of text.matchAll(/["'](assets\/[^"']+\.(?:m?js|css))["']/g)) {
          queue.push(`/${m[1]}`);
        }
      }
    }
  }
  return seen;
}

export function analyzeCustomerDist(distDir) {
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) return null;
  const html = fs.readFileSync(indexPath, 'utf8');
  const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  const htmlRefs = [...html.matchAll(/<(?:script|link)\b[^>]*>/g)]
    .map(([tag]) =>
      tag.startsWith('<script')
        ? attr(tag, 'src')
        : /^(?:modulepreload|stylesheet)$/.test(attr(tag, 'rel') ?? '')
          ? attr(tag, 'href')
          : null,
    )
    .filter((u) => u?.startsWith('/') && !u.startsWith('//'));

  const entrySet = walkStaticAssets(distDir, ['/index.html', ...htmlRefs]);
  const assetsDir = path.join(distDir, 'assets');
  const deskSeeds = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir)
        .filter((f) => /^(?:futures|DeskShell|perps)[^/]*\.(?:m?js|css)$/i.test(f))
        .map((f) => `/assets/${f}`)
    : [];
  const deskSet = walkStaticAssets(distDir, [...entrySet, ...deskSeeds]);

  const measureFile = (urlPath) => {
    const buf = fs.readFileSync(path.join(distDir, urlPath.replace(/^\/+/, '')));
    return {
      path: urlPath,
      rawBytes: buf.length,
      gzipBytes: gzipSize(buf),
      brotliBytes: brotliSize(buf),
    };
  };

  const entryFiles = [...entrySet].map(measureFile);
  const deskFiles = [...deskSet].map(measureFile);
  const sum = (files, field) => files.reduce((acc, f) => acc + f[field], 0);
  const largestDeskFiles = [...deskFiles].sort((a, b) => b.brotliBytes - a.brotliBytes).slice(0, 15);

  return {
    entryFileCount: entryFiles.length,
    entryRawBytes: sum(entryFiles, 'rawBytes'),
    entryGzipBytes: sum(entryFiles, 'gzipBytes'),
    entryBrotliBytes: sum(entryFiles, 'brotliBytes'),
    deskFileCount: deskFiles.length,
    deskRawBytes: sum(deskFiles, 'rawBytes'),
    deskGzipBytes: sum(deskFiles, 'gzipBytes'),
    deskBrotliBytes: sum(deskFiles, 'brotliBytes'),
    largestDeskFiles,
  };
}
