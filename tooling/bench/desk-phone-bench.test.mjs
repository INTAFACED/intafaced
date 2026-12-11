// The desk open bench's own arithmetic and parsers (#14464): its figures are only as good as the kinds it counts bytes in,
// the medians it takes over runs, the gate it reads and the arguments it takes.
import assert from 'node:assert/strict';
import { KINDS, kindOf, markdown, parseArgs, quantile, spread, summarize, tally, verdict } from './desk-phone-bench.mjs';
import { downstreamHeaders, upstreamHeaders } from './h2-front.mjs';

// Kinds: Chromium's resource types, and an address's ending where the type is "other"; nothing unknown is called JS.
{
  assert.equal(kindOf('Document'), 'document');
  assert.equal(kindOf('Script'), 'js');
  assert.equal(kindOf('Stylesheet'), 'css');
  assert.equal(kindOf('Font'), 'font');
  assert.equal(kindOf('Image'), 'image');
  assert.equal(kindOf('Fetch'), 'api');
  assert.equal(kindOf('XHR'), 'api');
  assert.equal(kindOf('WebSocket'), 'ws');
  assert.equal(kindOf('Other', 'http://127.0.0.1:3210/assets/index-abc.js'), 'js');
  assert.equal(kindOf('Other', 'http://127.0.0.1:3210/assets/x.woff2'), 'font');
  assert.equal(kindOf('Other', 'http://127.0.0.1:3210/manifest.webmanifest'), 'other');
  assert.equal(kindOf('Manifest', 'not a url'), 'other');
}

// A tally adds bytes by kind, counts a request only when asked (a WebSocket frame is bytes, not a request), and totals.
{
  const t = tally();
  t.add('js', 1000);
  t.add('js', 500);
  t.add('api', 200);
  t.add('ws', 0);
  t.add('ws', 50, false);
  t.add('css', -5);
  const s = t.snapshot();
  assert.equal(s.bytes.js, 1500);
  assert.equal(s.bytes.ws, 50);
  assert.equal(s.bytes.css, 0);
  assert.equal(s.bytes.total, 1750);
  assert.equal(s.requests.js, 2);
  assert.equal(s.requests.ws, 1);
  assert.equal(s.requests.total, 5);
  assert.deepEqual(Object.keys(s.bytes), [...KINDS, 'total']);
}

// Nearest-rank median and worst over the runs that gave a figure; a run with none is counted out, never as zero.
{
  assert.equal(quantile([5, 1, 3], 0.5), 3);
  assert.equal(quantile([4, 1, 3, 2], 0.5), 2);
  assert.equal(quantile([], 0.5), null);
  assert.deepEqual(spread([300, null, 100, 200]), { n: 3, of: 4, median: 200, max: 300 });
  assert.deepEqual(spread([null]), { n: 0, of: 1, median: null, max: null });
}

const open = (usableMs, js, miss = null) => {
  const t = tally();
  t.add('js', js);
  t.add('api', 100);
  return {
    frameMs: usableMs === null ? null : usableMs / 2,
    usableMs,
    toUsable: usableMs === null ? null : t.snapshot(),
    settled: t.snapshot(),
    miss,
  };
};

// A summary over five runs: medians of time and of each kind's bytes, and each miss named.
{
  const s = summarize([
    open(4000, 3000),
    open(5000, 2000),
    open(3000, 4000),
    open(null, 0, 'the desk frame never showed'),
    open(4500, 3500),
  ]);
  assert.equal(s.runs, 5);
  assert.deepEqual(s.usableMs, { n: 4, of: 5, median: 4000, max: 5000 });
  assert.equal(s.frameMs.median, 2000);
  assert.equal(s.bytesToUsable.js.median, 3000);
  assert.equal(s.bytesToUsable.total.median, 3100);
  assert.equal(s.bytesSettled.js.n, 5);
  assert.deepEqual(s.misses, ['the desk frame never showed']);
}

// The gate: a phone cold open under 1 s aims at bytes; over it, at time; no figure says so. Against a baseline, how many
// times faster and what share of the bytes went.
{
  const phone = (cold, bytes) => ({ cold: summarize([open(cold, bytes)]), warm: summarize([open(cold / 2, bytes / 4)]) });
  assert.equal(verdict(phone(800, 1000)).gate, 'bytes (cold already under 1 s)');
  assert.equal(verdict(phone(4000, 1000)).gate, 'time');
  assert.equal(verdict({ cold: summarize([open(null, 0, 'x')]) }).gate, 'no figure');
  const v = verdict(phone(400, 200), phone(4000, 1000));
  assert.equal(v.vsBaseline.cold.faster, 10);
  // 300 bytes (200 JS, 100 API) against 1,100: 72.7% fewer.
  assert.equal(v.vsBaseline.cold.bytesCutPct, 72.7);
}

// The arguments: the issue's defaults (5 runs, phone and computer, the desk where / lands), and a bad one refuses by name.
{
  const d = parseArgs([]);
  assert.equal(d.runs, 5);
  assert.deepEqual(d.sizes, ['phone', 'computer']);
  assert.equal(d.path, '/trade/futures');
  assert.equal(d.throttle, true);
  assert.equal(parseArgs(['--runs', '2', '--sizes', 'phone', '--no-throttle']).runs, 2);
  assert.equal(parseArgs(['--no-throttle']).throttle, false);
  assert.match(parseArgs(['--runs', '0']).error, /--runs/);
  assert.match(parseArgs(['--sizes', 'tablet']).error, /--sizes/);
  assert.match(parseArgs(['--path', 'trade']).error, /--path/);
  assert.match(parseArgs(['--what']).error, /unknown argument --what/);
  // The beta's protocol by default (HTTP/2 through Cloudflare); HTTP/1.1 to the stack by name; nothing else.
  assert.equal(d.protocol, 'h2');
  assert.equal(parseArgs(['--protocol', 'h1']).protocol, 'h1');
  assert.match(parseArgs(['--protocol', 'h3']).error, /--protocol/);
}

// The HTTP/2 front passes a request as the stack would see it without the front: the stack's host and origin, no
// HTTP/2 pseudo-header or hop header; and a redirect on the stack's host comes back on the front's.
{
  const upstream = { origin: 'http://127.0.0.1:3210', host: '127.0.0.1:3210' };
  const front = { origin: 'https://127.0.0.1:40001' };
  const up = upstreamHeaders(
    {
      ':method': 'GET',
      ':path': '/api/x',
      ':authority': '127.0.0.1:40001',
      origin: front.origin,
      referer: `${front.origin}/trade/futures`,
      cookie: 'a=1',
      connection: 'keep-alive',
      te: 'trailers',
    },
    upstream,
    front,
  );
  assert.deepEqual(up, { host: '127.0.0.1:3210', origin: upstream.origin, referer: `${upstream.origin}/trade/futures`, cookie: 'a=1' });
  // Another origin is passed as it came, so the stack still refuses what it would refuse.
  assert.equal(upstreamHeaders({ origin: 'https://elsewhere.test' }, upstream, front).origin, 'https://elsewhere.test');
  const down = downstreamHeaders(
    { location: `${upstream.origin}/trade`, 'transfer-encoding': 'chunked', 'cache-control': 'no-store' },
    upstream,
    front,
  );
  assert.deepEqual(down, { location: `${front.origin}/trade`, 'cache-control': 'no-store' });
}

// The report names every size and open, each kind's KiB, the gate and every open that gave no figure.
{
  const s = summarize([open(4000, 2048), open(null, 0, 'no live price')]);
  const md = markdown({
    label: 'run 1',
    at: '2026-12-07T00:00:00.000Z',
    commit: 'abc',
    stack: 'LOCAL TEST stack',
    path: '/trade/futures',
    runs: 2,
    settleMs: 10000,
    throttle: 'phone throttled',
    sizes: { phone: { cold: s, warm: s } },
    largest: [{ kind: 'js', bytes: 2048, path: '/assets/index.js' }],
    verdict: verdict({ cold: s, warm: s }),
  });
  assert.match(md, /\| phone \| cold \| 2000 \| 2000 \| - \| - \| 4000 \| 4000 \| 1 of 2 \|/);
  assert.match(md, /\| js \| 2 \| `\/assets\/index.js` \|/);
  assert.match(md, /\*\*Gate:\*\* time/);
  assert.match(md, /- phone cold: no live price/);
}
