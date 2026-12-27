#!/usr/bin/env node
/**
 * Says where a first visit's time goes, on the build in `dist` with the recorded answers: how long until the screen stands, and what the page did or waited
 * for meanwhile. A report and never a check: times differ from machine to machine, so only two builds measured in turns on one machine say anything.
 *
 *   node apps/customer/speed/time.mjs --only 'laptop desk' --runs 5
 *     --dist <folder>    another build        --line <Mbit/s>,<ms>   the way to the server (default 50,20)
 *     --answer <ms>      how long the services take for an answer (default 40)      --slow <n>   a processor n times slower
 *     --visitor          nobody is signed in    --query <words>  behind the address, such as from=film
 *     --profile <folder>   a .cpuprofile of each screen, for Chrome's flame chart
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { livePrices, readRecording, replay } from './replay.mjs';
import { SCREENS, SIZES } from './screens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const given = (name, usual) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? usual : process.argv[at + 1];
};
const middle = (all) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)];

/** Which kind of work a piece of the browser's own record is. */
const KINDS = [
  [
    'reading code',
    /^(v8\.compile|V8\.Compile|CompileScript|CompileModule|v8\.compileModule|EvaluateScript|v8\.evaluateModule|v8\.run|ParseHTML|v8\.produceCache)/i,
  ],
  ['tidying memory', /^(MinorGC|MajorGC|V8\.GC|BlinkGC|CppGC)/],
  [
    'style, layout, paint',
    /^(UpdateLayoutTree|Layout|PrePaint|Paint|Layerize|Commit|ParseAuthorStyleSheet|IntersectionObserver|HitTest|DecodeImage|PaintImage)/,
  ],
  ['running', /^(FunctionCall|TimerFire|RunMicrotasks|FireAnimationFrame|EventDispatch|FireIdleCallback|XHR|WebSocket|V8|v8|JSRoot)/],
];
const kindOf = (name) => KINDS.find(([, is]) => is.test(name))?.[0] ?? 'other';

/** Runs in the page: notes the moment at which all the words stand there. */
function watch(words) {
  const all = words.map((one) => new RegExp(one));
  window.__seen = [];
  const look = () => {
    const text = document.body?.innerText ?? '';
    if (all.every((one) => one.test(text))) {
      performance.mark('ruler-stands');
      window.__stands = performance.now();
    } else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  new PerformanceObserver((list) =>
    list
      .getEntries()
      .forEach(
        (one) =>
          (window.__largest = one.startTime) &&
          window.__seen.push(
            `${Math.round(one.startTime)} ${one.element?.tagName ?? ''}.${one.element?.className ?? ''} ${(one.element?.textContent ?? '').slice(0, 40)}`,
          ),
      ),
  ).observe({ type: 'largest-contentful-paint', buffered: true });
}

async function visit({ chromium, dist, recording, size, screen, line, wait, slow, query, visitor, profile }) {
  const server = await replay({ dist, recording, now: Date.now, wait });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...SIZES[size], baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
    const page = await context.newPage();
    server.asVisitor(screen.visitor === true || visitor);
    await livePrices(page, recording, Date.now).ready;
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    const [speed, latency] = line;
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency,
      downloadThroughput: (speed * 1e6) / 8,
      uploadThroughput: (speed * 1e6) / 16,
    });
    if (slow > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    const asked = new Map();
    cdp.on('Network.requestWillBeSent', ({ requestId, request, timestamp }) => asked.set(requestId, { url: request.url, from: timestamp }));
    for (const end of ['Network.loadingFinished', 'Network.loadingFailed'])
      cdp.on(end, ({ requestId, timestamp }) => Object.assign(asked.get(requestId) ?? {}, { to: timestamp }));
    await page.addInitScript(
      watch,
      screen.stands.map((one) => one.source),
    );
    const events = [];
    if (profile) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
      await cdp.send('Profiler.start');
    } else {
      cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value));
      await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        categories: 'devtools.timeline,v8,v8.execute,disabled-by-default-v8.compile,blink.user_timing,loading,toplevel',
      });
    }
    await page.goto(screen.path + (query ? `?${query}` : ''), { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__stands, undefined, { timeout: 60_000 });
    const [stands, first, largest] = await page.evaluate(() => [
      window.__stands,
      performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0,
      window.__largest ?? 0,
    ]);
    if (profile) {
      const { profile: took } = await cdp.send('Profiler.stop');
      fs.writeFileSync(path.join(profile, `${size}-${screen.name}.cpuprofile`), JSON.stringify(took));
      return { stands };
    }
    const over = new Promise((done) => cdp.once('Tracing.tracingComplete', done));
    await cdp.send('Tracing.end');
    await over;
    return { stands, first, largest, ...split(events, [...asked.values()], stands) };
  } finally {
    await browser.close();
    await server.close();
  }
}

/** Every millisecond until the screen stands has one name: what the page was doing, or, when it did nothing, what it waited for. */
function split(events, asked, stands) {
  const mark = events.find((one) => one.name === 'ruler-stands');
  const { pid, tid } = mark;
  const to = mark.ts;
  const from = to - stands * 1000;
  const mine = events
    .filter((one) => one.ph === 'X' && one.pid === pid && one.tid === tid && one.ts < to && one.ts + (one.dur ?? 0) > from && one.dur > 0)
    .filter((one) => !/^(RunTask|ThreadControllerImpl|ThreadPool|Scheduler|SequenceManager|LocalDOMWindow|Receive|Send)/.test(one.name))
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const took = {};
  const busy = [];
  const stack = [];
  const add = (kind, us) => (took[kind] = (took[kind] ?? 0) + us / 1000);
  const close = (until) => {
    while (stack.length && stack.at(-1).end <= until) {
      const one = stack.pop();
      add(one.kind, one.self);
    }
  };
  for (const one of mine) {
    const [start, end] = [Math.max(one.ts, from), Math.min(one.ts + one.dur, to)];
    close(start);
    const kind = kindOf(one.name);
    if (stack.length) stack.at(-1).self -= Math.min(end, stack.at(-1).end) - start;
    else busy.push([start, end]);
    stack.push({ end, self: end - start, kind: kind === 'other' && stack.length ? stack.at(-1).kind : kind });
  }
  close(Infinity);
  // The network's clock runs in seconds from the same beginning as the record's.
  const lines = asked.map((one) => ({ url: one.url, from: one.from * 1e6, to: (one.to ?? Infinity) * 1e6 }));
  const isAnswer = (one) => /\/(api|__test-wallet-provider)\//.test(one.url);
  let at = from;
  const gap = (start, end) => {
    for (let now = start; now < end; now += 500) {
      const open = lines.filter((one) => one.from <= now && one.to > now);
      const kind = open.some((one) => !isAnswer(one)) ? 'waits for files' : open.some(isAnswer) ? 'waits for answers' : 'waits for nothing';
      add(kind, Math.min(500, end - now));
    }
  };
  for (const [start, end] of busy) {
    if (start > at) gap(at, start);
    at = Math.max(at, end);
  }
  if (at < to) gap(at, to);
  return {
    took,
    files: lines.filter((one) => !isAnswer(one) && one.from < to).length,
    answers: lines.filter((one) => isAnswer(one) && one.from < to).length,
  };
}

const { chromium } = await import('@playwright/test');
const recording = readRecording(given('recording'));
const dist = path.resolve(given('dist', path.join(HERE, '..', 'dist')));
const profile = given('profile');
if (profile) fs.mkdirSync(profile, { recursive: true });
const how = {
  chromium,
  dist,
  recording,
  line: given('line', '50,20').split(',').map(Number),
  wait: Number(given('answer', 40)),
  slow: Number(given('slow', 1)),
  query: given('query', ''),
  visitor: process.argv.includes('--visitor'),
  profile,
};
const NAMES = [
  'waits for files',
  'reading code',
  'running',
  'tidying memory',
  'style, layout, paint',
  'waits for answers',
  'waits for nothing',
  'other',
];
console.log(
  ['', 'stands', 'first paint', 'largest', ...NAMES]
    .map((one, i) => (i ? one.padStart(Math.max(9, one.length + 2)) : one.padEnd(18)))
    .join(''),
);
for (const [size, screens] of Object.entries(SCREENS))
  for (const screen of screens) {
    if (!`${size} ${screen.name}`.includes(given('only', ''))) continue;
    const all = [];
    for (let run = 0; run < Number(given('runs', profile ? 1 : 5)); run++) all.push(await visit({ ...how, size, screen }));
    if (profile) continue;
    const cells = [
      middle(all.map((one) => one.stands)),
      middle(all.map((one) => one.first)),
      middle(all.map((one) => one.largest)),
      ...NAMES.map((name) => middle(all.map((one) => one.took[name] ?? 0))),
    ];
    const names = ['stands', 'first paint', 'largest', ...NAMES];
    console.log(
      `${`${size} ${screen.name}`.padEnd(18)}${cells.map((n, i) => `${Math.round(n)}`.padStart(Math.max(9, names[i].length + 2))).join('')}`,
    );
  }
