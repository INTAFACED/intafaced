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
  overCeilings,
  parseArgs,
  parseStat,
  placeOf,
  profileSummary,
  quantile,
  readFrames,
  recordsCodeReach,
  requestsByPath,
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
// --max-cpu is <process>=<ms> for a process the bench watches; --identity-profile names its file (#12344).
{
  assert.deepEqual(parseArgs(['--max-cpu', 'identity=2', '--max-cpu', 'edge=1.5']).maxCpu, { identity: 2, edge: 1.5 });
  assert.match(parseArgs(['--max-cpu', 'identity']).error, /--max-cpu/);
  assert.match(parseArgs(['--max-cpu', 'nobody=2']).error, /--max-cpu/);
  assert.deepEqual(parseArgs([]).maxCpu, {});
  assert.equal(parseArgs(['--identity-profile', '/x/i.cpuprofile']).identityProfile, '/x/i.cpuprofile');
  assert.match(parseArgs(['--identity-profile']).error, /needs a value/);
}

// A ceiling is checked at every load, and a process with no figure counts as over it, never as within.
{
  const orders = [
    { load: '1x', cpuPerCycleMs: { identity: 1.9, edge: 3 } },
    { load: '10x', cpuPerCycleMs: { identity: 2.1 } },
  ];
  assert.deepEqual(overCeilings(orders, { identity: 2 }), [{ process: 'identity', load: '10x', msPerCycle: 2.1, ceiling: 2 }]);
  assert.deepEqual(overCeilings(orders, { edge: 5 }), [{ process: 'edge', load: '10x', msPerCycle: null, ceiling: 5 }]);
  assert.deepEqual(overCeilings([orders[0]], { identity: 2 }), []);
}

// Each sample is charged to our nearest own frame above it, wherever its self time went; idle is nobody's.
// root → handler (services/svc-x) → verify (a package) → hash (Node); gc and idle hang off root. 1 ms a sample.
{
  const root = '/repo';
  const frame = (functionName, url = '', lineNumber = 0) => ({ functionName, url, lineNumber });
  const profile = {
    nodes: [
      { id: 1, callFrame: frame('(root)', '', -1), children: [2, 5, 6] },
      { id: 2, callFrame: frame('handler', 'file:///repo/services/svc-x/dist/door.js', 9), children: [3] },
      { id: 3, callFrame: frame('verify', 'file:///repo/node_modules/.pnpm/jose@5/node_modules/jose/v.js'), children: [4] },
      { id: 4, callFrame: frame('hash', 'node:internal/crypto/hash'), children: [] },
      { id: 5, callFrame: frame('(garbage collector)', '', -1), children: [] },
      { id: 6, callFrame: frame('(idle)', '', -1), children: [] },
    ],
    samples: [3, 3, 4, 2, 5, 6],
    timeDeltas: [0, 1000, 1000, 1000, 1000, 1000, 1000],
  };
  const s = profileSummary(profile, { cycles: 2, root });
  assert.deepEqual(
    s.ownCallers.map((r) => [r.name, r.msPerCycle]),
    [
      ['handler services/svc-x/dist/door.js:10', 2],
      ['(no own frame above it)', 0.5],
    ],
  );
}

// The report names svc-identity's profile, its own callers, and each figure over its ceiling.
{
  const base = {
    label: 'run 1',
    at: '2026-12-02T00:00:00.000Z',
    commit: 'abc',
    stack: 'TEST',
    orders: [],
    live: [],
    memory: { 'svc-trade': {} },
    notes: [],
  };
  const md = markdown({
    ...base,
    identityProfile: {
      load: '10x',
      sampledMs: 900,
      cycles: 600,
      places: [{ name: 'npm jose', msPerCycle: 1.2, share: 40 }],
      functions: [{ name: 'a|b', msPerCycle: 1, share: 30 }],
      ownCallers: [{ name: 'handler services/svc-identity/dist/door.js:10', msPerCycle: 1.4, share: 47 }],
      requests: [{ name: 'GET /internal/sessions/:id', perCycle: 4 }],
    },
    ceilings: { max: { identity: 2 }, over: [{ process: 'identity', load: '10x', msPerCycle: 3, ceiling: 2 }] },
  });
  assert.match(md, /svc-identity's CPU profile under one more 10x order load/);
  assert.match(md, /\| npm jose \| 1\.2 \| 40% \|/);
  assert.match(md, /\| `a\\\|b` \| 1 \| 30% \|/);
  assert.match(md, /\| `handler services\/svc-identity\/dist\/door\.js:10` \| 1\.4 \| 47% \|/);
  assert.match(md, /\| `GET \/internal\/sessions\/:id` \| 4 \|/);
  assert.match(md, /Over its ceiling:\*\* identity at 10x: 3 ms per cycle \(ceiling 2\)/);
  assert.match(markdown({ ...base, ceilings: { max: { identity: 2 }, over: [] } }), /Within every ceiling:\*\* identity ≤ 2 ms/);
}
// A service's requests by door, from its Fastify log: ids and queries folded, other lines and bad JSON skipped.
{
  const line = (method, url) => JSON.stringify({ level: 30, req: { method, url }, msg: 'incoming request' });
  const log = [
    line('GET', '/internal/sessions/25f2f5dd-c5f9-49ae-a42d-cfaeb1b7de6b'),
    line('GET', '/internal/sessions/4d9ab30d-1537-407d-bce1-4fa190820f18'),
    line('GET', '/internal/api-keys/0123456789abcdef0123?x=1'),
    line('POST', '/trpc/auth.me?batch=1'),
    JSON.stringify({ level: 30, res: { statusCode: 200 }, msg: 'request completed' }),
    '{"msg":"incoming request", broken',
  ].join('\n');
  assert.deepEqual(requestsByPath(log, 2), [
    { name: 'GET /internal/sessions/:id', perCycle: 1 },
    { name: 'GET /internal/api-keys/:id', perCycle: 0.5 },
    { name: 'POST /trpc/auth.me', perCycle: 0.5 },
  ]);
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
