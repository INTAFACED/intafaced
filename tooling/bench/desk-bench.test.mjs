// The desk bench's own arithmetic and parsers (#12188): its figures are only as good as the quantiles, the /proc reads,
// the book it keeps from svc-ws's frames and the frames it reads off the socket.
import assert from 'node:assert/strict';
import {
  barMisses,
  bookKeeper,
  busyCores,
  clientFrame,
  latencySummary,
  loopbackFor,
  markdown,
  parseArgs,
  parseStat,
  placeOf,
  profileSummary,
  quantile,
  readFrames,
  recordsCodeReach,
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

console.log('desk-bench: quantiles, args, /proc reads, the kept book, WebSocket frames, addresses and the report');

// #12338's bar: 95% of the asked cycles, place p99 under 500 ms, no error; each miss is named, none when it holds.
{
  const opts = { seconds: 30, paceMs: 1000 };
  const ok = { testers: 80, cycles: 2280, place: { p99: 499.9 }, errorRate: 0 };
  assert.deepEqual(barMisses(ok, opts), []);
  assert.deepEqual(barMisses({ testers: 80, cycles: 627, place: { p99: 4100 }, errorRate: 0.01 }, opts), [
    '627 of 2400 cycles asked done, under 95%',
    'place p99 4100 ms, not under 500 ms',
    'error rate 1.00%, not 0%',
  ]);
  assert.deepEqual(barMisses({ ...ok, cycles: 2279 }, opts), ['2279 of 2400 cycles asked done, under 95%']);
  assert.deepEqual(barMisses({ ...ok, place: { p99: 500 } }, opts), ['place p99 500 ms, not under 500 ms']);
  assert.deepEqual(barMisses({ ...ok, place: { p99: null } }, opts), ['place p99 null ms, not under 500 ms']);
  assert.equal(parseArgs(['--bar', '--profile', '/x/t.cpuprofile']).bar, true);
  assert.equal(parseArgs(['--bar', '--profile', '/x/t.cpuprofile']).profile, '/x/t.cpuprofile');
  assert.match(parseArgs(['--profile']).error, /needs a value/);
}

// A profile's self time: by function and by place, per cycle, from the sample deltas; V8's own nodes keep their names.
{
  const root = '/repo';
  assert.equal(placeOf('', root), 'V8 / native');
  assert.equal(placeOf('node:internal/streams/x', root), 'Node internals');
  assert.equal(placeOf('file:///repo/services/svc-trade/dist/a.js', root), 'services/svc-trade/dist/a.js');
  assert.equal(placeOf('file:///repo/node_modules/.pnpm/pg@8/node_modules/pg/lib/x.js', root), 'npm pg');
  assert.equal(placeOf('file:///repo/node_modules/@noble/curves/x.js', root), 'npm @noble/curves');
  const profile = {
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 } },
      { id: 2, callFrame: { functionName: 'sign', url: 'file:///repo/node_modules/@noble/curves/x.js', lineNumber: 9 } },
      { id: 3, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
      { id: 4, callFrame: { functionName: '', url: 'file:///repo/services/svc-trade/dist/a.js', lineNumber: 0 } },
    ],
    samples: [2, 2, 3, 4],
    timeDeltas: [0, 3000, 1000, 2000, 4000],
  };
  const s = profileSummary(profile, { cycles: 2, root });
  assert.equal(s.sampledMs, 10);
  assert.deepEqual(s.functions, [
    { name: 'sign npm @noble/curves:10', msPerCycle: 2, share: 40 },
    { name: '(anonymous) services/svc-trade/dist/a.js:1', msPerCycle: 2, share: 40 },
    { name: '(garbage collector)', msPerCycle: 1, share: 20 },
  ]);
  assert.deepEqual(
    s.places.map((p) => [p.name, p.share]),
    [
      ['npm @noble/curves', 40],
      ['services/svc-trade/dist/a.js', 40],
      ['(garbage collector)', 20],
    ],
  );
}
console.log('desk-bench: bar and profile summary ok');

// The code-reach recorder is seen in a service's cmdline only as its preload, so the bench refuses the stack that runs it.
{
  assert.equal(
    recordsCodeReach(
      ['/usr/bin/node', '--import', 'file:///r/tooling/scripts/service-reach.mjs', '/r/services/svc-trade/dist/index.js', ''].join('\0'),
    ),
    true,
  );
  assert.equal(recordsCodeReach(['/usr/bin/node', '--import', '/r/tooling/scripts/service-reach.mjs', 'x.js', ''].join('\0')), true);
  assert.equal(recordsCodeReach(['/usr/bin/node', '/r/services/svc-trade/dist/index.js', ''].join('\0')), false);
}

// The machine's busy cores over a load: user..steal ticks less idle and iowait, per second of wall time (100 ticks a second).
{
  const before = 'cpu  100 0 100 1000 0 0 0 0 0 0';
  const after = 'cpu  400 0 200 1200 100 0 0 0 0 0';
  // 400 busy ticks (300 user, 100 system) over 2 s is 2 cores; 300 idle and iowait ticks are not counted.
  assert.equal(busyCores(before, after, 2000), 2);
}
