#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeCustomerDist,
  compareSeries,
  formatChecklist,
  loadWarnings,
  measureHttpRequest,
  median,
  noiseOfSeries,
  round,
  runAbRounds,
  summarizeSeries,
  watchMachine,
} from './core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..', '..');
const SERVER_BUDGET_MS = 20;
const RENDER_BUDGET_MS = 100;
const PHONE_TARGET_MS = 2_601;
const PHONE_DOWNLOAD_BPS = (1.6 * 1024 * 1024) / 8;
const PHONE_RTT_MS = 150;

const LIVE_JOURNEY_ENDPOINTS = [
  { name: 'edge.health', path: '/health' },
  { name: 'trade.time', path: '/api/v1/time' },
  { name: 'trade.chartsOwnerValues', path: '/api/v1/charts/owner-values' },
  { name: 'trade.venueStatus', path: '/api/v1/venue/status' },
  { name: 'trade.venueMarkets', path: '/api/v1/venue/markets' },
  { name: 'trade.venueChartMarkets', path: '/api/v1/venue/chart-markets' },
  { name: 'trade.venueTickers', path: '/api/v1/venue/tickers' },
  { name: 'trade.venueMarketStates', path: '/api/v1/venue/market-states' },
  { name: 'trade.venueBestPrices', path: '/api/v1/venue/best-prices?symbol=BTC-PERP' },
  { name: 'trade.venueBook', path: '/api/v1/venue/book?symbol=BTC-PERP&depth=10' },
  { name: 'trade.venueTrades', path: '/api/v1/venue/trades?symbol=BTC-PERP&limit=30' },
  { name: 'trade.venueCandles', path: '/api/v1/venue/candles?symbol=BTC-PERP&interval=5m&limit=240' },
];

export function analyzeEarlyReads(repoRoot) {
  const file = path.join(repoRoot, 'apps/customer/src/app/early-reads.ts');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const deskBlock = /const DESK_READS[\s\S]*?=\s*\[([\s\S]*?)\];/.exec(text)?.[1] ?? '';
  const marketBlock = /const marketReads[\s\S]*?=>\s*\[([\s\S]*?)\];/.exec(text)?.[1] ?? '';
  const countItems = (block) => (block.match(/\{\s*(?:path|record)\s*:/g) ?? []).length;
  const upfrontReads = countItems(deskBlock) + (text.includes("path: '/venue/markets'") ? 1 : 0);
  const chainedReads = countItems(marketBlock);
  const hasChainedMarketWaterfall = chainedReads > 0 && /\.then\([\s\S]*?marketReads\(/.test(text);
  const waterfallRtts = hasChainedMarketWaterfall ? 2 : 1;
  return {
    upfrontReads,
    chainedReads,
    totalEarlyReads: upfrontReads + chainedReads,
    waterfallRtts,
  };
}

export function analyzeDeskBottlenecks(options) {
  const { repoRoot, distPath, phoneReportPath } = options;
  const dist = analyzeCustomerDist(distPath);
  const earlyReads = analyzeEarlyReads(repoRoot);
  const phoneReport = phoneReportPath && fs.existsSync(phoneReportPath) ? JSON.parse(fs.readFileSync(phoneReportPath, 'utf8')) : null;
  const deskBrotliBytes = dist?.deskBrotliBytes ?? null;
  const waterfallRtts = earlyReads?.waterfallRtts ?? 1;
  const linkFloorMs =
    deskBrotliBytes === null ? null : round((deskBrotliBytes / PHONE_DOWNLOAD_BPS) * 1_000 + waterfallRtts * PHONE_RTT_MS, 1);
  const byteBudgetAtTarget = Math.max(0, Math.floor(((PHONE_TARGET_MS - waterfallRtts * PHONE_RTT_MS) / 1_000) * PHONE_DOWNLOAD_BPS));
  const bytesOverPhoneFloor = deskBrotliBytes === null ? null : Math.max(0, deskBrotliBytes - byteBudgetAtTarget);
  return {
    dist,
    earlyReads,
    linkFloorMs,
    byteBudgetAtTarget,
    bytesOverPhoneFloor,
    phoneColdFrameMs: phoneReport?.sizes?.phone?.cold?.frameMs?.median ?? null,
    phoneColdUsableMs: phoneReport?.sizes?.phone?.cold?.usableMs?.median ?? null,
    phoneWarmUsableMs: phoneReport?.sizes?.phone?.warm?.usableMs?.median ?? null,
    phoneBytesToUsable: phoneReport?.sizes?.phone?.cold?.bytesToUsable?.total?.median ?? null,
    phoneRequestsToUsable: phoneReport?.sizes?.phone?.cold?.requestsToUsable?.total?.median ?? null,
  };
}

export function parseJourneyTimings(reportPath) {
  if (!reportPath || !fs.existsSync(reportPath)) return { endpoints: [], renders: [] };
  const raw = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const endpoints = [];
  const renders = [];
  const apiRows = Array.isArray(raw.endpoints) ? raw.endpoints : Array.isArray(raw.api) ? raw.api : [];
  for (const row of apiRows) {
    if (typeof row?.name !== 'string') continue;
    const p50Ms = Number(row.p50Ms ?? row.p50 ?? row.ms);
    const p99Ms = Number(row.p99Ms ?? row.p99 ?? row.maxMs ?? p50Ms);
    if (!Number.isFinite(p50Ms)) continue;
    endpoints.push({
      name: row.name,
      p50Ms: round(p50Ms, 2),
      p99Ms: round(p99Ms, 2),
      overBudget: p50Ms > SERVER_BUDGET_MS || p99Ms > SERVER_BUDGET_MS,
      errors: Number(row.errors ?? 0),
    });
  }
  const renderRows = Array.isArray(raw.renders) ? raw.renders : Array.isArray(raw.interactions) ? raw.interactions : [];
  for (const row of renderRows) {
    if (typeof row?.name !== 'string') continue;
    const p50Ms = Number(row.p50Ms ?? row.p50 ?? row.ms);
    const p99Ms = Number(row.p99Ms ?? row.p99 ?? row.maxMs ?? p50Ms);
    if (!Number.isFinite(p50Ms)) continue;
    renders.push({
      name: row.name,
      p50Ms: round(p50Ms, 2),
      p99Ms: round(p99Ms, 2),
      overBudget: p50Ms > RENDER_BUDGET_MS || p99Ms > RENDER_BUDGET_MS,
      errors: Number(row.errors ?? 0),
    });
  }
  return { endpoints, renders };
}

async function probeLiveEndpoints(baseUrl, samples) {
  const base = baseUrl.replace(/\/$/, '');
  const results = [];
  for (const ep of LIVE_JOURNEY_ENDPOINTS) {
    const url = `${base}${ep.path}`;
    for (let w = 0; w < 2; w += 1) {
      await measureHttpRequest({ url, acceptEncoding: 'gzip' }).catch(() => undefined);
    }
    const timings = [];
    const wireBytes = [];
    let errors = 0;
    for (let i = 0; i < samples; i += 1) {
      try {
        const res = await measureHttpRequest({ url, acceptEncoding: 'gzip' });
        if (res.status >= 200 && res.status < 400) {
          timings.push(res.elapsedMs);
          wireBytes.push(res.totalWireBytes);
        } else {
          errors += 1;
        }
      } catch {
        errors += 1;
      }
    }
    const stats = summarizeSeries(timings, 2);
    results.push({
      name: ep.name,
      path: ep.path,
      samples: stats.n,
      p50Ms: stats.median,
      p95Ms: stats.p95,
      p99Ms: stats.p99,
      maxMs: stats.max,
      medianWireBytes: wireBytes.length ? round(median(wireBytes), 0) : null,
      overBudget: (stats.p99 ?? 0) > SERVER_BUDGET_MS || (stats.median ?? 0) > SERVER_BUDGET_MS,
      errors,
    });
  }
  return results;
}

function probeLocalWsEndpoints(repoRoot) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intafaced-lat-'));
  const resultPath = path.join(tmpDir, 'ws-lat.json');
  try {
    const res = spawnSync('pnpm', ['--filter', '@intafaced/svc-ws', 'exec', 'vitest', 'run', 'src/transfer-budget.integration.test.ts'], {
      cwd: repoRoot,
      env: { ...process.env, INTAFACED_WIRE_BENCH_RESULT_PATH: resultPath },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    if (res.status !== 0 || !fs.existsSync(resultPath)) {
      throw new Error(`svc-ws latency probe failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`.trim());
    }
    const data = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    return (data.scenarios ?? [])
      .filter((s) => s.mode === 'compressed')
      .map((s) => ({
        name: `svc-ws.${s.scenario}`,
        path: s.transport === 'http' ? s.scenario : '/stream',
        samples: 1,
        p50Ms: s.elapsedMs,
        p95Ms: s.elapsedMs,
        p99Ms: s.elapsedMs,
        maxMs: s.elapsedMs,
        medianWireBytes: s.totalWireBytes,
        overBudget: s.elapsedMs > SERVER_BUDGET_MS,
        errors: s.errors,
      }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function runOneRound(options) {
  const { repoRoot, only, distPath, stackUrl, samples, phoneReportPath, journeyReportPath } = options;
  const stop = watchMachine();
  let endpoints = [];
  let renders = [];
  if (only === 'all' || only === 'server') {
    endpoints = stackUrl ? await probeLiveEndpoints(stackUrl, samples) : probeLocalWsEndpoints(repoRoot);
    if (journeyReportPath) {
      const parsed = parseJourneyTimings(journeyReportPath);
      endpoints = [...endpoints, ...parsed.endpoints];
      renders = parsed.renders;
    }
  }
  const desk = only === 'all' || only === 'desk' ? analyzeDeskBottlenecks({ repoRoot, distPath, phoneReportPath }) : null;
  const machine = stop();
  const endpointsOver20ms = endpoints.filter((e) => e.overBudget).length;
  const rendersOver100ms = renders.filter((r) => r.overBudget).length;
  const errors =
    endpoints.reduce((a, e) => a + (e.errors ?? 0), 0) +
    renders.reduce((a, r) => a + (r.errors ?? 0), 0) +
    ((only === 'all' || only === 'desk') && desk?.dist === null ? 1 : 0);
  const workCount = endpoints.reduce((a, e) => a + (e.samples ?? 1), 0) + renders.length + (desk?.dist?.deskFileCount ?? 0);

  return {
    at: new Date().toISOString(),
    machine,
    endpoints,
    renders,
    desk,
    endpointsOver20ms,
    rendersOver100ms,
    errors,
    workCount,
  };
}

export function extractLatencySeries(snapshot) {
  const series = new Map();
  const push = (metric, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    const list = series.get(metric) ?? [];
    list.push(value);
    series.set(metric, list);
  };
  for (const run of snapshot.runs ?? []) {
    push('budget.endpointsOver20ms', run.endpointsOver20ms);
    push('budget.rendersOver100ms', run.rendersOver100ms);
    for (const ep of run.endpoints ?? []) {
      push(`api.${ep.name}.p50Ms`, ep.p50Ms);
      push(`api.${ep.name}.p99Ms`, ep.p99Ms);
    }
    for (const rd of run.renders ?? []) {
      push(`render.${rd.name}.p50Ms`, rd.p50Ms);
      push(`render.${rd.name}.p99Ms`, rd.p99Ms);
    }
    if (run.desk) {
      push('desk.linkFloorMs', run.desk.linkFloorMs);
      push('desk.bytesOverPhoneFloorBytes', run.desk.bytesOverPhoneFloor);
      push('desk.totalEarlyReads', run.desk.earlyReads?.totalEarlyReads);
      push('desk.waterfallRtts', run.desk.earlyReads?.waterfallRtts);
      push('desk.deskBrotliBytes', run.desk.dist?.deskBrotliBytes);
      push('desk.deskFileCount', run.desk.dist?.deskFileCount);
      push('desk.phoneColdUsableMs', run.desk.phoneColdUsableMs);
      push('desk.phoneWarmUsableMs', run.desk.phoneWarmUsableMs);
    }
  }
  return series;
}

export function formatLatencySummary(snapshot) {
  const series = extractLatencySeries(snapshot);
  const runs = snapshot.runs ?? [];
  const latest = runs[runs.length - 1];
  const cpus = latest?.machine?.cpus ?? os.cpus().length;
  const warnings = loadWarnings(snapshot.label ?? 'run', runs, cpus);
  const lines = [
    `### Latency & phone-desk report: ${snapshot.label ?? 'run'} (${runs.length} round${runs.length === 1 ? '' : 's'})`,
    '',
    `Commit: \`${snapshot.commit ?? 'unknown'}\` | Server >${SERVER_BUDGET_MS}ms: ${latest?.endpointsOver20ms ?? 0} | Render >${RENDER_BUDGET_MS}ms: ${latest?.rendersOver100ms ?? 0} | Errors: ${runs.reduce((a, r) => a + (r.errors ?? 0), 0)}`,
    '',
    '| metric | median | min | max |',
    '| :-- | --: | --: | --: |',
  ];
  for (const [metric, xs] of [...series.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const ordered = [...xs].sort((a, b) => a - b);
    lines.push(`| ${metric} | ${round(median(xs), 2)} | ${round(ordered[0], 2)} | ${round(ordered[ordered.length - 1], 2)} |`);
  }
  if (latest?.endpoints?.length) {
    lines.push(
      '',
      `**Endpoint latency (budget: <= ${SERVER_BUDGET_MS} ms)**`,
      '',
      '| endpoint | samples | p50 ms | p99 ms | max ms | wire bytes | budget | errors |',
      '| :-- | --: | --: | --: | --: | --: | :-: | --: |',
    );
    for (const ep of [...latest.endpoints].sort((a, b) => (b.p99Ms ?? 0) - (a.p99Ms ?? 0))) {
      lines.push(
        `| ${ep.name} | ${ep.samples} | ${ep.p50Ms ?? '-'} | ${ep.p99Ms ?? '-'} | ${ep.maxMs ?? '-'} | ${ep.medianWireBytes ?? '-'} | ${ep.overBudget ? 'OVER' : 'ok'} | ${ep.errors} |`,
      );
    }
  }
  if (latest?.desk) {
    const d = latest.desk;
    lines.push(
      '',
      `**Phone-desk open bottlenecks (target <= ${PHONE_TARGET_MS} ms usable on 1.6 Mb/s, 150 ms RTT)**`,
      '',
      `- Desk open brotli: **${d.dist?.deskBrotliBytes ?? '-'} B** across **${d.dist?.deskFileCount ?? '-'} files** (entry: ${d.dist?.entryBrotliBytes ?? '-'} B)`,
      `- Early reads: **${d.earlyReads?.totalEarlyReads ?? '-'}** (${d.earlyReads?.upfrontReads ?? '-'} upfront + ${d.earlyReads?.chainedReads ?? '-'} chained; waterfall RTTs: **${d.earlyReads?.waterfallRtts ?? '-'}**)`,
      `- Physical 4G link floor: **${d.linkFloorMs ?? '-'} ms** (max brotli budget at ${PHONE_TARGET_MS} ms: ${d.byteBudgetAtTarget} B; over floor by **${d.bytesOverPhoneFloor ?? '-'} B**)`,
    );
  }
  if (warnings.length > 0) {
    lines.push('', ...warnings.map((w) => `> Warning: ${w}`));
  }
  lines.push(
    '',
    formatChecklist({
      limiter: 'Real HTTP loopback timings (server serialization/routing) + 4G link floor (200 KiB/s, 150 ms RTT) on real dist chunks',
      tuned: 'Production Customer dist build; live probes warm up 2 requests before sampling; gzip Accept-Encoding enabled',
      bounds: 'Physical 4G floor computed from brotli bytes / 209,715 B/s + waterfall RTT * 150 ms',
      errors: `${runs.reduce((a, r) => a + (r.errors ?? 0), 0)} errors across ${runs.length} round(s)`,
      reproducibility: `${runs.length} round(s); use \`ab <dirA> <dirB> --rounds 5\` for alternating A/B/B/A + A/A noise floor`,
      relevance: 'Flags every journey API >20 ms server-side and decomposes the 6.6 s / 860 KiB phone-desk open budget',
      workHappened: `${latest?.workCount ?? 0} verified HTTP responses + desk assets checked inside timed windows`,
    }),
  );
  return lines.join('\n');
}

function readGitCommit(repoRoot) {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'unknown';
}

export function parseLatencyArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') return { command: 'help' };
  const out = {
    command,
    positional: [],
    only: 'all',
    rounds: command === 'ab' ? 4 : 3,
    samples: 15,
    stackUrl: process.env.EDGE_URL ?? null,
    phoneReport: null,
    journeyReport: null,
    out: null,
    dist: null,
    floors: null,
    threshold: 10,
    failOnRegression: false,
    label: null,
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const next = rest[i + 1];
    switch (arg) {
      case '--only':
        out.only = next;
        i += 1;
        break;
      case '--rounds':
        out.rounds = Number(next);
        i += 1;
        break;
      case '--samples':
        out.samples = Number(next);
        i += 1;
        break;
      case '--stack-url':
        out.stackUrl = next;
        i += 1;
        break;
      case '--phone-report':
        out.phoneReport = next;
        i += 1;
        break;
      case '--journey-report':
        out.journeyReport = next;
        i += 1;
        break;
      case '--out':
        out.out = next;
        i += 1;
        break;
      case '--dist':
        out.dist = next;
        i += 1;
        break;
      case '--floors':
        out.floors = next;
        i += 1;
        break;
      case '--threshold':
        out.threshold = Number(next);
        i += 1;
        break;
      case '--label':
        out.label = next;
        i += 1;
        break;
      case '--fail-on-regression':
        out.failOnRegression = true;
        break;
      default:
        out.positional.push(arg);
        break;
    }
  }
  return out;
}

async function main(argv) {
  const opts = parseLatencyArgs(argv);
  if (opts.command === 'help') {
    console.log(
      'usage: report-latency.mjs run [--only all|server|desk] [--rounds N] [--samples N] [--stack-url URL] [--phone-report FILE] [--journey-report FILE] [--out FILE] | ab <dirA> <dirB> [--rounds N] [--out DIR] | compare <a.json> <b.json> [--floors FILE] [--fail-on-regression] | noise <a.json> <b.json> [--out FILE] | summary <file.json>',
    );
    return 0;
  }
  if (opts.command === 'run') {
    const repoRoot = DEFAULT_ROOT;
    const distPath = opts.dist ? path.resolve(opts.dist) : path.join(repoRoot, 'apps/customer/dist');
    const runs = [];
    for (let i = 0; i < opts.rounds; i += 1) {
      runs.push(
        await runOneRound({
          repoRoot,
          only: opts.only,
          distPath,
          stackUrl: opts.stackUrl,
          samples: opts.samples,
          phoneReportPath: opts.phoneReport ? path.resolve(opts.phoneReport) : null,
          journeyReportPath: opts.journeyReport ? path.resolve(opts.journeyReport) : null,
        }),
      );
    }
    const snapshot = {
      schemaVersion: 1,
      kind: 'latency',
      label: opts.label ?? 'current',
      commit: readGitCommit(repoRoot),
      only: opts.only,
      runs,
    };
    console.log(formatLatencySummary(snapshot));
    if (opts.out) {
      fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
      fs.writeFileSync(path.resolve(opts.out), `${JSON.stringify(snapshot, null, 2)}\n`);
    }
    return runs.some((r) => r.errors > 0) ? 1 : 0;
  }
  if (opts.command === 'ab') {
    const [dirA, dirB] = opts.positional;
    if (!dirA || !dirB) throw new Error('ab requires <checkoutA> <checkoutB>');
    const dirs = [path.resolve(dirA), path.resolve(dirB)];
    const outDir = opts.out ? path.resolve(opts.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'intafaced-lat-ab-'));
    fs.mkdirSync(outDir, { recursive: true });
    const { saved, order } = await runAbRounds({
      rounds: opts.rounds,
      outDir,
      onLog: (line) => console.error(`report-latency ab: ${line}`),
      runSide: async (side) =>
        runOneRound({
          repoRoot: dirs[side],
          only: opts.only,
          distPath: path.join(dirs[side], 'apps/customer/dist'),
          stackUrl: opts.stackUrl,
          samples: opts.samples,
          phoneReportPath: opts.phoneReport ? path.resolve(opts.phoneReport) : null,
          journeyReportPath: opts.journeyReport ? path.resolve(opts.journeyReport) : null,
        }),
      save: async (side, runs) => {
        const snapshot = {
          schemaVersion: 1,
          kind: 'latency',
          label: side === 0 ? 'before (A)' : 'after (B)',
          commit: readGitCommit(dirs[side]),
          only: opts.only,
          runs,
        };
        const file = path.join(outDir, side === 0 ? 'a.json' : 'b.json');
        fs.writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
        return snapshot;
      },
    });
    const floors = opts.floors ? JSON.parse(fs.readFileSync(path.resolve(opts.floors), 'utf8')) : null;
    const cpus = saved[0].runs[0]?.machine?.cpus ?? os.cpus().length;
    const warnings = [...loadWarnings('A', saved[0].runs, cpus), ...loadWarnings('B', saved[1].runs, cpus)];
    const cmp = compareSeries(extractLatencySeries(saved[0]), extractLatencySeries(saved[1]), {
      header: [
        `### Latency A/B comparison (${opts.rounds} alternating rounds: ${order.join(' ')})`,
        `A: \`${saved[0].commit}\` (${dirs[0]}) vs B: \`${saved[1].commit}\` (${dirs[1]})`,
        ...warnings.map((w) => `> Warning: ${w}`),
      ],
      thresholdPct: opts.threshold,
      floors,
    });
    console.log(cmp.table);
    console.error(`saved A/B snapshots in ${outDir}`);
    return opts.failOnRegression && cmp.regressed.length > 0 ? 1 : 0;
  }
  if (opts.command === 'compare') {
    const [beforeFile, afterFile] = opts.positional;
    if (!beforeFile || !afterFile) throw new Error('compare requires <before.json> <after.json>');
    const before = JSON.parse(fs.readFileSync(path.resolve(beforeFile), 'utf8'));
    const after = JSON.parse(fs.readFileSync(path.resolve(afterFile), 'utf8'));
    const floors = opts.floors ? JSON.parse(fs.readFileSync(path.resolve(opts.floors), 'utf8')) : null;
    const cmp = compareSeries(extractLatencySeries(before), extractLatencySeries(after), {
      header: [`### Latency comparison: ${before.label ?? beforeFile} vs ${after.label ?? afterFile}`],
      thresholdPct: opts.threshold,
      floors,
    });
    console.log(cmp.table);
    return opts.failOnRegression && cmp.regressed.length > 0 ? 1 : 0;
  }
  if (opts.command === 'noise') {
    const [fileA, fileB] = opts.positional;
    if (!fileA || !fileB) throw new Error('noise requires <a.json> <b.json>');
    const a = JSON.parse(fs.readFileSync(path.resolve(fileA), 'utf8'));
    const b = JSON.parse(fs.readFileSync(path.resolve(fileB), 'utf8'));
    const cal = noiseOfSeries([[extractLatencySeries(a), extractLatencySeries(b)]], process.platform);
    console.log(cal.table);
    if (opts.out) {
      fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
      fs.writeFileSync(path.resolve(opts.out), `${JSON.stringify(cal.floors, null, 2)}\n`);
    }
    return 0;
  }
  if (opts.command === 'summary') {
    const [file] = opts.positional;
    if (!file) throw new Error('summary requires <file.json>');
    console.log(formatLatencySummary(JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))));
    return 0;
  }
  throw new Error(`unknown command: ${opts.command}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`report-latency: ${err.message}`);
      process.exit(1);
    },
  );
}
