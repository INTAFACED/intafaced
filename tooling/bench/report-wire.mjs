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
  median,
  noiseOfSeries,
  round,
  runAbRounds,
  watchMachine,
} from './core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..', '..');

function runWsTransferSuite(repoRoot) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intafaced-wire-'));
  const resultPath = path.join(tmpDir, 'ws-transfer.json');
  try {
    const res = spawnSync('pnpm', ['--filter', '@intafaced/svc-ws', 'exec', 'vitest', 'run', 'src/transfer-budget.integration.test.ts'], {
      cwd: repoRoot,
      env: { ...process.env, INTAFACED_WIRE_BENCH_RESULT_PATH: resultPath },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    if (res.status !== 0 || !fs.existsSync(resultPath)) {
      throw new Error(`svc-ws transfer budget failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`.trim());
    }
    return JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function runOneRound(options) {
  const { repoRoot, only, distPath } = options;
  const stop = watchMachine();
  const ws = only === 'all' || only === 'ws' ? runWsTransferSuite(repoRoot) : null;
  const dist = only === 'all' || only === 'dist' ? analyzeCustomerDist(distPath) : null;
  const machine = stop();
  const wsCompressed = ws?.totals?.compressedWireBytes ?? 0;
  const wsUncompressed = ws?.totals?.uncompressedWireBytes ?? 0;
  const deskBrotli = dist?.deskBrotliBytes ?? 0;
  const weightedSessionWireBytes = deskBrotli + wsCompressed;
  const errors = (ws?.totals?.totalErrors ?? 0) + (only !== 'ws' && dist === null ? 1 : 0);
  const workCount = (ws?.totals?.totalFrames ?? 0) + (dist?.deskFileCount ?? 0);
  return {
    at: new Date().toISOString(),
    machine,
    ws,
    dist,
    weightedSessionWireBytes,
    wsCompressedWireBytes: wsCompressed,
    wsUncompressedWireBytes: wsUncompressed,
    errors,
    workCount,
  };
}

export function extractWireSeries(snapshot) {
  const series = new Map();
  const push = (metric, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return;
    const list = series.get(metric) ?? [];
    list.push(value);
    series.set(metric, list);
  };
  for (const run of snapshot.runs ?? []) {
    push('session.weightedWireBytes', run.weightedSessionWireBytes);
    if (run.dist) {
      push('dist.entryBrotliBytes', run.dist.entryBrotliBytes);
      push('dist.entryGzipBytes', run.dist.entryGzipBytes);
      push('dist.entryRawBytes', run.dist.entryRawBytes);
      push('dist.deskBrotliBytes', run.dist.deskBrotliBytes);
      push('dist.deskGzipBytes', run.dist.deskGzipBytes);
      push('dist.deskRawBytes', run.dist.deskRawBytes);
      push('dist.deskFileCount', run.dist.deskFileCount);
    }
    if (run.ws) {
      push('ws.totalCompressedWireBytes', run.ws.totals.compressedWireBytes);
      push('ws.totalUncompressedWireBytes', run.ws.totals.uncompressedWireBytes);
      for (const sc of run.ws.scenarios ?? []) {
        push(`${sc.mode}.${sc.scenario}.wireBytes`, sc.totalWireBytes);
        push(`${sc.mode}.${sc.scenario}.decodedBytes`, sc.decodedBytes);
      }
    }
  }
  return series;
}

export function formatWireSummary(snapshot) {
  const series = extractWireSeries(snapshot);
  const runs = snapshot.runs ?? [];
  const latest = runs[runs.length - 1];
  const cpus = latest?.machine?.cpus ?? os.cpus().length;
  const warnings = loadWarnings(snapshot.label ?? 'run', runs, cpus);
  const lines = [
    `### Wire transfer report: ${snapshot.label ?? 'run'} (${runs.length} round${runs.length === 1 ? '' : 's'})`,
    '',
    `Commit: \`${snapshot.commit ?? 'unknown'}\` | Errors: ${runs.reduce((a, r) => a + (r.errors ?? 0), 0)} | Work units: ${latest?.workCount ?? 0}`,
    '',
    '| metric | median | min | max |',
    '| :-- | --: | --: | --: |',
  ];
  for (const [metric, xs] of [...series.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const ordered = [...xs].sort((a, b) => a - b);
    lines.push(`| ${metric} | ${round(median(xs), 1)} | ${round(ordered[0], 1)} | ${round(ordered[ordered.length - 1], 1)} |`);
  }
  if (latest?.dist?.largestDeskFiles?.length) {
    lines.push(
      '',
      '**Largest desk-open files (brotli / gzip / raw bytes)**',
      '',
      '| file | brotli | gzip | raw |',
      '| :-- | --: | --: | --: |',
    );
    for (const f of latest.dist.largestDeskFiles) {
      lines.push(`| \`${f.path}\` | ${f.brotliBytes} | ${f.gzipBytes} | ${f.rawBytes} |`);
    }
  }
  if (latest?.ws?.scenarios?.length) {
    lines.push(
      '',
      '**HTTP + WebSocket transport detail (last round)**',
      '',
      '| mode | scenario | transport | encoding | rx | tx | total wire | decoded | frames | ms | errors |',
      '| :-- | :-- | :-- | :-- | --: | --: | --: | --: | --: | --: | --: |',
    );
    for (const s of latest.ws.scenarios) {
      lines.push(
        `| ${s.mode} | ${s.scenario} | ${s.transport} | ${s.encoding} | ${s.rxWireBytes} | ${s.txWireBytes} | ${s.totalWireBytes} | ${s.decodedBytes} | ${s.frames} | ${s.elapsedMs} | ${s.errors} |`,
      );
    }
  }
  if (warnings.length > 0) {
    lines.push('', ...warnings.map((w) => `> Warning: ${w}`));
  }
  lines.push(
    '',
    formatChecklist({
      limiter: 'Real TCP socket RX+TX bytes (svc-ws) + production Rolldown/Vite brotli/gzip chunks (apps/customer/dist)',
      tuned: 'Production dist build + real Fastify/ws sockets; compressed vs uncompressed measured side-by-side',
      bounds: 'Wire bytes verified >= 0 and decoded bytes >= encoded payload; brotli quality 11 matches CI ceilings.mjs',
      errors: `${runs.reduce((a, r) => a + (r.errors ?? 0), 0)} errors across ${runs.length} round(s)`,
      reproducibility: `${runs.length} round(s); use \`ab <dirA> <dirB> --rounds 5\` for alternating A/B/B/A + A/A noise floor`,
      relevance: 'Covers cold desk JS/CSS download + live HTTP depth/trades + mux WS open, burst, and delta resume',
      workHappened: `${latest?.workCount ?? 0} verified frames + files decoded per round inside the measured window`,
    }),
  );
  return lines.join('\n');
}

function readGitCommit(repoRoot) {
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : 'unknown';
}

export function parseWireArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') return { command: 'help' };
  const out = {
    command,
    positional: [],
    only: 'all',
    rounds: command === 'ab' ? 4 : 3,
    out: null,
    dist: null,
    floors: null,
    threshold: 5,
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
  const opts = parseWireArgs(argv);
  if (opts.command === 'help') {
    console.log(
      'usage: report-wire.mjs run [--only all|ws|dist] [--rounds N] [--out FILE] | ab <dirA> <dirB> [--rounds N] [--out DIR] | compare <a.json> <b.json> [--floors FILE] [--fail-on-regression] | noise <a.json> <b.json> [--out FILE] | summary <file.json>',
    );
    return 0;
  }
  if (opts.command === 'run') {
    const repoRoot = DEFAULT_ROOT;
    const distPath = opts.dist ? path.resolve(opts.dist) : path.join(repoRoot, 'apps/customer/dist');
    const runs = [];
    for (let i = 0; i < opts.rounds; i += 1) {
      runs.push(runOneRound({ repoRoot, only: opts.only, distPath }));
    }
    const snapshot = {
      schemaVersion: 1,
      kind: 'wire',
      label: opts.label ?? 'current',
      commit: readGitCommit(repoRoot),
      only: opts.only,
      runs,
    };
    console.log(formatWireSummary(snapshot));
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
    const outDir = opts.out ? path.resolve(opts.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'intafaced-wire-ab-'));
    fs.mkdirSync(outDir, { recursive: true });
    const { saved, order } = await runAbRounds({
      rounds: opts.rounds,
      outDir,
      onLog: (line) => console.error(`report-wire ab: ${line}`),
      runSide: async (side) =>
        runOneRound({
          repoRoot: dirs[side],
          only: opts.only,
          distPath: path.join(dirs[side], 'apps/customer/dist'),
        }),
      save: async (side, runs) => {
        const snapshot = {
          schemaVersion: 1,
          kind: 'wire',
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
    const cmp = compareSeries(extractWireSeries(saved[0]), extractWireSeries(saved[1]), {
      header: [
        `### Wire A/B comparison (${opts.rounds} alternating rounds: ${order.join(' ')})`,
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
    const cmp = compareSeries(extractWireSeries(before), extractWireSeries(after), {
      header: [`### Wire comparison: ${before.label ?? beforeFile} vs ${after.label ?? afterFile}`],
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
    const cal = noiseOfSeries([[extractWireSeries(a), extractWireSeries(b)]], process.platform);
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
    console.log(formatWireSummary(JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))));
    return 0;
  }
  throw new Error(`unknown command: ${opts.command}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`report-wire: ${err.message}`);
      process.exit(1);
    },
  );
}
