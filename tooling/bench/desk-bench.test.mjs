// The desk bench's own arithmetic and parsers (#12188): its figures are only as good as the quantiles, the /proc reads,
// the book it keeps from svc-ws's frames and the frames it reads off the socket.
import assert from 'node:assert/strict';
import {
  bookKeeper,
  clientFrame,
  latencySummary,
  loopbackFor,
  markdown,
  parseArgs,
  parseStat,
  profileSummary,
  quantile,
  readFrames,
  treeOf,
} from './desk-bench.mjs';

// Nearest-rank quantiles: p50 of 1..100 is 50, p99 is 99, and nothing gives null rather than a made-up zero.
{
  const ms = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(quantile(ms, 0.5), 50);
  assert.equal(quantile(ms, 0.99), 99);
  assert.equal(quantile(ms, 1), 100);
  assert.equal(quantile([], 0.5), null);
  assert.deepEqual(latencySummary([]), { n: 0, p50: null, p99: null, max: null });
  assert.deepEqual(latencySummary([1.04, 2.06]), { n: 2, p50: 1, p99: 2.1, max: 2.1 });
}

// The arguments: defaults are the issue's (8 testers, 1/100/1000 subscribers), and a bad count refuses by name.
{
  assert.deepEqual(parseArgs([]).subscribers, [1, 100, 1000]);
  assert.equal(parseArgs([]).wave, 8);
  assert.equal(parseArgs(['--seconds', '5', '--wave', '2']).seconds, 5);
  assert.match(parseArgs(['--seconds', '0']).error, /--seconds/);
  assert.match(parseArgs(['--subscribers', '1,x']).error, /--subscribers/);
  assert.match(parseArgs(['--what']).error, /unknown argument/);
}

// /proc/<pid>/stat: a name with spaces and parentheses never shifts the fields; CPU is utime + stime.
{
  const line = '4242 (node (svc) x) S 7 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 11 0 123 456 789';
  assert.deepEqual(parseStat(line), { pid: 4242, ppid: 7, cpuTicks: 300 });
  assert.deepEqual(treeOf(1, { 1: 0, 2: 1, 3: 2, 4: 9 }).sort(), [1, 2, 3]);
  assert.deepEqual(treeOf(5, { 1: 0 }), []);
}

// The book a subscriber keeps: a snapshot replaces it, a delta's "0" removes a level, and the best bid follows.
{
  const b = bookKeeper();
  assert.equal(
    b.apply({
      type: 'snapshot',
      bids: [
        ['59990', '1'],
        ['59980', '2'],
      ],
      asks: [],
    }),
    true,
  );
  assert.equal(b.bestBid(), 59990);
  b.apply({
    type: 'delta',
    bids: [
      ['59990', '0'],
      ['60290', '1'],
    ],
    asks: [],
  });
  assert.equal(b.bestBid(), 60290);
  assert.equal(b.apply({ type: 'trade' }), false);
  b.apply({ type: 'snapshot', bids: [], asks: [] });
  assert.equal(b.bestBid(), null);
}

// WebSocket frames: short, 16-bit and 64-bit lengths, and a frame cut in half waits for the rest.
{
  const text = (s) => {
    const p = Buffer.from(s);
    const head =
      p.length < 126
        ? Buffer.from([0x81, p.length])
        : p.length < 65536
          ? Buffer.from([0x81, 126, p.length >> 8, p.length & 0xff])
          : Buffer.concat([
              Buffer.from([0x81, 127]),
              (() => {
                const b = Buffer.alloc(8);
                b.writeBigUInt64BE(BigInt(p.length));
                return b;
              })(),
            ]);
    return Buffer.concat([head, p]);
  };
  const big = 'x'.repeat(70_000);
  const all = Buffer.concat([text('{"a":1}'), text('y'.repeat(300)), text(big)]);
  const { frames, rest } = readFrames(all);
  assert.deepEqual(
    frames.map((f) => f.payload.length),
    [7, 300, 70_000],
  );
  assert.equal(rest.length, 0);
  const cut = readFrames(all.subarray(0, 20));
  assert.equal(cut.frames.length, 1);
  assert.equal(cut.rest.length, 20 - 9);
  // A client frame is masked, and unmasking it gives the payload back.
  const f = clientFrame(0xa, Buffer.from('ping!'));
  assert.equal(f[1] & 0x80, 0x80);
  const mask = f.subarray(2, 6);
  assert.equal(Buffer.from(f.subarray(6).map((b, i) => b ^ mask[i % 4])).toString(), 'ping!');
}

// Each client leaves from its own loopback address, never .0, .1 or .255, so no per-address limit is shared by many.
{
  const seen = new Set(Array.from({ length: 1100 }, (_, i) => loopbackFor(i, 1000)));
  assert.equal(seen.size, 1100);
  for (const a of seen) {
    const last = Number(a.split('.')[3]);
    assert.match(a, /^127\.\d+\.\d+\.\d+$/);
    assert.ok(last >= 2 && last <= 251, a);
  }
}

// The report names a service the stack does not run as not running, never with a figure.
{
  const md = markdown({
    label: 'run 1',
    at: '2026-12-02T00:00:00.000Z',
    commit: 'abc',
    stack: 'TEST',
    orders: [
      {
        load: '1x',
        testers: 8,
        cycles: 10,
        place: { p50: 5 },
        cancel: { p50: 4 },
        errorRate: 0,
        errors: {},
        cpuPerCycleMs: { trade: 1.5 },
      },
    ],
    live: [{ subscribers: 1, connected: 1, moves: 10, messagesPerSecond: 4, delay: { p50: 300 }, cpuPercent: { ws: 1 } }],
    memory: { 'svc-trade': { 'at rest': 200, 'orders 1x': 210 }, 'svc-market': {} },
    notes: ['svc-market is not running on this stack'],
  });
  assert.match(md, /\| svc-market \| not running \| not running \|/);
  assert.match(md, /\| svc-trade \| 200 \| 210 \|/);
  assert.match(md, /\| 1x \| 8 \| 10 \| 5 \|/);
}

// A V8 profile summed (#12339): idle time is set apart, self time goes to the sampled function, and each of our files on a
// sample's stack carries it once (a recursive file never twice), so a background job's file holds what it caused below it.
{
  const frame = (functionName, url, lineNumber = 0) => ({ functionName, url, lineNumber });
  const profile = {
    nodes: [
      { id: 1, callFrame: frame('(root)', ''), children: [2, 3, 6] },
      { id: 2, callFrame: frame('(idle)', ''), children: [] },
      { id: 3, callFrame: frame('tick', 'file:///w/services/svc-trade/src/venue/balance-watch.ts', 234), children: [4] },
      { id: 4, callFrame: frame('readOne', 'file:///w/services/svc-trade/src/venue/balance-watch.ts', 260), children: [5] },
      { id: 5, callFrame: frame('query', 'file:///w/node_modules/.pnpm/postgres@3/node_modules/postgres/src/index.js', 9), children: [] },
      { id: 6, callFrame: frame('(garbage collector)', ''), children: [] },
    ],
    samples: [2, 2, 5, 4, 6, 5],
    timeDeltas: [1000, 1000, 2000, 1000, 1000, 1000],
  };
  const out = profileSummary(profile);
  assert.equal(out.totalMs, 7);
  assert.equal(out.busyMs, 5);
  assert.deepEqual(out.byFile, [{ name: 'services/svc-trade/src/venue/balance-watch.ts', ms: 4, percentOfBusy: 80 }]);
  assert.deepEqual(out.self[0], { name: 'query npm:postgres:10', ms: 3, percentOfBusy: 60 });
  assert.ok(out.self.some((r) => r.name === '(garbage collector)' && r.ms === 1));
  assert.deepEqual(parseArgs(['--idle-seconds', '5']).idleSeconds, 5);
  assert.equal(parseArgs([]).idleSeconds, 20);
}

console.log('desk-bench: quantiles, args, /proc reads, the kept book, WebSocket frames, addresses, the report and the profile summary');
