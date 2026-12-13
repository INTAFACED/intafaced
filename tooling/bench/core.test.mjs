import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  analyzeCustomerDist,
  bootstrapMedianDifference,
  compareSeries,
  formatChecklist,
  loadWarnings,
  measureHttpRequest,
  median,
  noiseOfSeries,
  percentile,
  round,
  runAbRounds,
  summarizeSeries,
  watchMachine,
} from './core.mjs';
import {
  analyzeDeskBottlenecks,
  analyzeEarlyReads,
  extractLatencySeries,
  formatLatencySummary,
  parseJourneyTimings,
  parseLatencyArgs,
} from './report-latency.mjs';
import { extractWireSeries, formatWireSummary, parseWireArgs } from './report-wire.mjs';

// Catches: non-alternating A/B round ordering that lets thermal or load drift bias one checkout; static checks do not verify A B B A interleaving.
test('runAbRounds alternates A B then B A and persists each side incrementally', async () => {
  const saves = [];
  const { order, runs } = await runAbRounds({
    rounds: 4,
    outDir: '/tmp/ab-test',
    runSide: async (side, roundIndex) => ({ side, roundIndex }),
    save: async (side, items) => {
      saves.push(`${side}:${items.length}`);
      return [...items];
    },
  });
  assert.deepEqual(order, ['A', 'B', 'B', 'A', 'A', 'B', 'B', 'A']);
  assert.equal(runs[0].length, 4);
  assert.equal(runs[1].length, 4);
  assert.ok(saves.includes('0:4') && saves.includes('1:4'));
});

// Catches: broken bootstrap CI, A/A noise floor calibration, or missing contention warning in shared bench core; lint and types cannot verify statistical gating.
test('compareSeries, noiseOfSeries, and loadWarnings gate real regressions and flag machine contention', () => {
  assert.equal(round(1.2345, 2), 1.23);
  assert.equal(median([10, 30, 20]), 20);
  assert.equal(percentile([10, 20, 30, 40, 50], 95), 50);
  assert.equal(summarizeSeries([10, 20, 30]).p99, 30);

  const a = new Map([['wireBytes', [1000, 1010, 1005, 995, 1000]]]);
  const b = new Map([['wireBytes', [500, 505, 498, 502, 500]]]);
  const [lo, hi] = bootstrapMedianDifference(a.get('wireBytes'), b.get('wireBytes'));
  assert.ok(hi < -400 && lo <= hi);

  const noise = noiseOfSeries([[a, new Map([['wireBytes', [1002, 998, 1004, 999, 1001]]])]], 'linux');
  assert.equal(noise.floors.floors.wireBytes.gate, true);

  const cmp = compareSeries(a, b, { floors: noise.floors });
  assert.deepEqual(cmp.improved, ['wireBytes']);
  assert.deepEqual(cmp.regressed, []);

  const warnings = loadWarnings('A', [{ machine: { load1: 14, otherCpuCores: 6 } }], 16);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /contention/);
  const stop = watchMachine(60_000);
  assert.ok(stop().cpus >= 1);
  assert.match(
    formatChecklist({ limiter: 'a', tuned: 'b', bounds: 'c', errors: '0', reproducibility: '5', relevance: 'e2e', workHappened: 'ok' }),
    /1\. Why not double/,
  );
});

// Catches: miscounted HTTP RX+TX socket bytes or broken gzip decompression in measureHttpRequest; mocks cannot prove real socket byte accounting.
test('measureHttpRequest counts real TCP RX+TX bytes and verifies gzip decompression', async () => {
  const payload = JSON.stringify({ ok: true, items: Array.from({ length: 40 }, (_, i) => `row-${i}`) });
  const gzipped = zlib.gzipSync(Buffer.from(payload, 'utf8'));
  const server = http.createServer((req, res) => {
    const wantsGzip = String(req.headers['accept-encoding'] ?? '').includes('gzip');
    if (wantsGzip) {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
      res.end(gzipped);
    } else {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(payload);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const gz = await measureHttpRequest({ url: `http://127.0.0.1:${port}/test`, acceptEncoding: 'gzip' });
    const raw = await measureHttpRequest({ url: `http://127.0.0.1:${port}/test`, acceptEncoding: 'identity' });
    assert.equal(gz.status, 200);
    assert.equal(gz.contentEncoding, 'gzip');
    assert.equal(gz.decodedBody.toString('utf8'), payload);
    assert.equal(raw.decodedBody.toString('utf8'), payload);
    assert.ok(gz.rxWireBytes > 0 && gz.txWireBytes > 0);
    assert.ok(gz.rxWireBytes < raw.rxWireBytes);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// Catches: broken dist chunk discovery or report formatting in report-wire and report-latency; CLI argument and summary parsers have no other coverage.
test('report-wire and report-latency analyze dist graphs, early reads, and journey timings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-core-test-'));
  try {
    const dist = path.join(tmp, 'dist');
    fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(dist, 'index.html'),
      '<script type="module" src="/assets/index-1.js"></script><link rel="stylesheet" href="/assets/index-1.css">',
    );
    fs.writeFileSync(path.join(dist, 'assets/index-1.js'), 'import "./shared-1.js"; console.log(1);');
    fs.writeFileSync(path.join(dist, 'assets/shared-1.js'), 'export const x = 1;');
    fs.writeFileSync(path.join(dist, 'assets/index-1.css'), 'body{color:#fff}');
    fs.writeFileSync(path.join(dist, 'assets/futures-1.js'), 'import "./shared-1.js"; export default 1;');

    const analyzed = analyzeCustomerDist(dist);
    assert.equal(analyzed.entryFileCount, 4);
    assert.equal(analyzed.deskFileCount, 5);
    assert.ok(analyzed.deskBrotliBytes >= analyzed.entryBrotliBytes);

    const earlyPath = path.join(tmp, 'apps/customer/src/app');
    fs.mkdirSync(earlyPath, { recursive: true });
    fs.writeFileSync(
      path.join(earlyPath, 'early-reads.ts'),
      "const DESK_READS = [{ path: '/venue/status' }]; const marketReads = () => [{ path: '/venue/book' }]; api.prime({ path: '/venue/markets' }).then(() => marketReads('BTC'));",
    );
    const early = analyzeEarlyReads(tmp);
    assert.deepEqual(early, { upfrontReads: 2, chainedReads: 1, totalEarlyReads: 3, waterfallRtts: 2 });

    const journeyFile = path.join(tmp, 'journey.json');
    fs.writeFileSync(
      journeyFile,
      JSON.stringify({
        endpoints: [{ name: 'trade.place', p50Ms: 25, p99Ms: 40 }],
        renders: [{ name: 'desk.open', p50Ms: 120, p99Ms: 150 }],
      }),
    );
    const parsed = parseJourneyTimings(journeyFile);
    assert.equal(parsed.endpoints[0].overBudget, true);
    assert.equal(parsed.renders[0].overBudget, true);

    const desk = analyzeDeskBottlenecks({ repoRoot: tmp, distPath: dist, phoneReportPath: null });
    assert.ok(desk.linkFloorMs > 300);

    assert.equal(parseWireArgs(['run', '--only', 'dist', '--rounds', '2']).rounds, 2);
    assert.equal(parseLatencyArgs(['run', '--samples', '5']).samples, 5);

    const wireSnap = {
      label: 't',
      commit: 'abc',
      runs: [
        {
          weightedSessionWireBytes: 100,
          dist: analyzed,
          ws: null,
          errors: 0,
          workCount: 5,
          machine: { cpus: 4, load1: 0.5, otherCpuCores: 0.1 },
        },
      ],
    };
    assert.equal(extractWireSeries(wireSnap).get('session.weightedWireBytes')[0], 100);
    assert.match(formatWireSummary(wireSnap), /Wire transfer report/);

    const latSnap = {
      label: 't',
      commit: 'abc',
      runs: [
        {
          endpointsOver20ms: 1,
          rendersOver100ms: 1,
          endpoints: parsed.endpoints,
          renders: parsed.renders,
          desk,
          errors: 0,
          workCount: 5,
          machine: { cpus: 4, load1: 0.5, otherCpuCores: 0.1 },
        },
      ],
    };
    assert.equal(extractLatencySeries(latSnap).get('budget.endpointsOver20ms')[0], 1);
    assert.match(formatLatencySummary(latSnap), /Latency & phone-desk report/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
