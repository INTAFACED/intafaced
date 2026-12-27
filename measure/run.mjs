// node run.mjs <dist> <rec.json> <out folder> [ahead|cold] [trace] : one press at the film's link
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from './server.mjs';
const [dist, rec, out, how = 'ahead', ...more] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
const s = await serve(dist, rec);
const chrome =
  process.env.CHROME ??
  {
    win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    linux: '/usr/bin/google-chrome',
  }[process.platform];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-'));
const size = process.env.SIZE ?? '1536,860';
const c = spawn(
  chrome,
  [
    '--remote-debugging-port=0',
    `--user-data-dir=${dir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-component-update',
    '--disable-background-networking',
    `--window-size=${size}`,
    ...(JSON.parse(process.env.FLAGS_JSON ?? 'null') ?? (process.env.FLAGS ?? '').split(' ').filter(Boolean)),
    `http://127.0.0.1:${s.port}/film${how === 'cold' ? '?cold' : ''}`,
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
const ws = await new Promise((go, no) => {
  let b = '';
  c.stderr.on('data', (d) => {
    b += d;
    const m = /ws:\/\/\S+/.exec(b);
    if (m) go(m[0]);
  });
  setTimeout(() => no(new Error('no Chrome: ' + b.slice(0, 500))), 40000);
});
const sock = new WebSocket(ws);
await new Promise((r) => (sock.onopen = r));
let id = 0;
const waits = new Map(),
  hears = [];
sock.onmessage = (m) => {
  const j = JSON.parse(m.data);
  if (j.id) {
    waits.get(j.id)?.(j);
    waits.delete(j.id);
  } else for (const h of hears) h(j);
};
const call = (method, params = {}, sessionId) =>
  new Promise((go) => {
    waits.set(++id, (j) => go(j.result ?? j));
    sock.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
const info = await call('Browser.getVersion');
const until = async (kind, ms) => {
  const end = Date.now() + ms;
  for (;;) {
    const x = s.said.find((one) => one.kind === kind);
    if (x) return x;
    if (Date.now() > end) return null;
    await wait(100);
  }
};
const ready = how === 'cold' ? await wait(1500) : await until('ready', +(process.env.READY_MS ?? 60000));
await wait(2500);
console.error(
  'ready',
  !!ready,
  'asked',
  s.asked.length,
  s.asked.map((x) => x[2].slice(0, 60) + ' ' + x[3]).join('; '),
  JSON.stringify((await call('Target.getTargets')).targetInfos.map((t) => [t.type, t.subtype, t.url])),
);
if (more.includes('trace'))
  await call('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      recordMode: 'recordAsMuchAsPossible',
      includedCategories: [
        'devtools.timeline',
        'disabled-by-default-devtools.timeline',
        'blink.user_timing',
        'loading',
        'navigation',
        'latencyInfo',
        'toplevel',
        'v8.execute',
        ...(more.includes('cpu') ? ['disabled-by-default-v8.cpu_profiler'] : []),
        ...(more.includes('shots') ? ['disabled-by-default-devtools.screenshot'] : []),
      ],
    },
  });
const events = [];
hears.push((j) => {
  if (j.method === 'Tracing.dataCollected') events.push(...j.params.value);
});
const pressed = Date.now();
s.go();
const seen = await until(how === 'cold' ? 'cold' : 'seen', 25000);
if (more.includes('trace')) {
  const done = new Promise((r) => hears.push((j) => j.method === 'Tracing.tracingComplete' && r()));
  await call('Tracing.end');
  await done;
  fs.writeFileSync(path.join(out, 'trace.json'), JSON.stringify({ traceEvents: events }));
}
const shot = await call('Target.getTargets')
  .then(async ({ targetInfos }) => {
    const t = targetInfos.find((x) => x.type === 'page' && x.url.includes('/trade'));
    const a = await call('Target.attachToTarget', { targetId: t.targetId, flatten: true });
    return call('Page.captureScreenshot', { format: 'png' }, a.sessionId);
  })
  .catch(() => null);
if (shot?.data) fs.writeFileSync(path.join(out, 'end.png'), Buffer.from(shot.data, 'base64'));
const from = seen ? (how === 'cold' ? 0 : seen.activation) : 0,
  rel = (x) => Math.round(x - from);
const fcp = seen?.all.find((x) => x[1] === 'paint' && x[2][0] === 'first-contentful-paint')?.[2][1];
console.error(
  'said',
  s.said
    .map((x) => [x.screen, x.kind, x.ahead, Math.round(x.activation), Math.round(x.changed ?? 0), x.canvases, x.text, x.why])
    .join(' | '),
);
const result = {
  browser: info.product,
  how,
  readyAt: ready ? Math.round(ready.all.at(-1)?.[0] ?? 0) : null,
  ahead: seen?.ahead,
  changed: seen?.changed ? rel(seen.changed) : null,
  frame: seen ? rel(seen.all.find((x) => x[1] === 'frame')?.[0] ?? NaN) : null,
  firstPicture: fcp === undefined ? null : rel(fcp),
  canvases: seen?.canvases,
  missed: s.asked.filter((x) => x[3] === 404).map((x) => x[2]),
};
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ result, seen, ready, asked: s.asked, pressed }, null, 1));
console.log(JSON.stringify(result));
if (seen)
  for (const x of seen.all.filter((x) => x[1] === 'long-animation-frame' && x[2].start + x[2].dur >= from).slice(0, 6))
    console.log(
      `  frame from ${rel(x[2].start)} for ${Math.round(x[2].dur)}, drawing starts ${rel(x[2].render)}, layout ${rel(x[2].layout)}, shown ${x[2].shown ? rel(x[2].shown) : '-'}\n` +
        x[2].scripts.map((y) => `    ${rel(y[0])} +${y[1]} (layout ${y[2]}) ${y[3]} ${y[4]} ${y[5]} ${y[6]}`).join('\n'),
    );
c.kill();
s.close();
sock.close();
await wait(300);
try {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
} catch {}
process.exit(0);
