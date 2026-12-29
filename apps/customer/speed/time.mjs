#!/usr/bin/env node
/**
 * Says where a first visit's time goes, on the build in `dist` with the recorded answers: how long until the screen stands, and what the page did or waited
 * for meanwhile. "All there" is the moment from which nothing on it says that it still loads, such as a chart. A report and never a check: times differ from
 * machine to machine, so only two builds measured in turns on one machine say anything.
 *
 *   node apps/customer/speed/time.mjs --only 'laptop desk' --runs 5
 *     --dist <folder>    another build        --line <Mbit/s>,<ms>   the way to the server (default 50,20)
 *     --answer <ms>      how long the services take for an answer (default 40)      --slow <n>   a processor n times slower
 *     --query <words>    behind the address, such as from=film
 *     --profile <folder>   a .cpuprofile of each screen, for Chrome's flame chart
 *     --again            the second visit of the same browser, with all it kept from the first; with --updated, after a new version of every file
 *     --unlit            without painting the light behind the glass: a machine without a graphics card paints it with the processor, which no phone does
 *     --files            also each file and answer until it stands: when it was asked for, when it was there, and its bytes
 *     --presses          how long each press takes instead: until the next picture answers it, and until what it opened stands still
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs';
import { press, SCREENS, SIZES } from './screens.mjs';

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
  // Asking what a person can read lays the page out, so it is asked again only after something in it changed.
  let changed = true;
  new MutationObserver(() => (changed = true)).observe(document, { childList: true, characterData: true, attributes: true, subtree: true });
  window.__seen = [];
  const look = () => {
    const text = changed ? (document.body?.innerText ?? '') : '';
    if (changed && !window.__stands && all.every((one) => one.test(text))) {
      performance.mark('ruler-stands');
      window.__stands = performance.now();
    }
    if (changed && window.__stands && !/Loading|Opening/.test(text)) window.__there = performance.now();
    else requestAnimationFrame(look);
    changed = false;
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
  // For --presses: when a hand pressed, the picture that answered it, and every moment in which a word or a part of the page changed.
  const hand = (window.__hand = { from: 0, at: null, answered: 0, changed: [] });
  for (const kind of ['pointerdown', 'keydown']) addEventListener(kind, (event) => (hand.at ??= event.timeStamp), true);
  new PerformanceObserver((list) => {
    for (const one of list.getEntries())
      if (hand.at !== null && one.startTime >= hand.at) hand.answered = Math.max(hand.answered, one.duration);
  }).observe({ type: 'event', durationThreshold: 16 });
  new MutationObserver(() => hand.changed.push(performance.now())).observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
  });
}

/** So long nothing changes before a page counts as standing still, and so long it is watched after a press. */
const STILL = 400,
  WATCHED = 2_000;
/** Each press of a screen, one after the other. A press may open files that aren't there yet: then the wait for them is part of it, as for a person. */
async function presses(page, prices, screen, size) {
  const all = [];
  // A person looks before they press, and what the page fetches at rest is there by then.
  await page.waitForFunction((ms) => performance.now() - window.__stands >= ms, 3_000, { polling: 100 });
  for (const step of screen.presses ?? []) {
    // An order is only reviewed at a fresh price. After it nothing moves by itself, so every change belongs to the press.
    for (const kind of ['marks', 'book', 'trades']) prices.next(kind);
    // The prices are drawn, and then the press begins on a quiet page. One that never rests is pressed after three seconds.
    await page.evaluate(() => Object.assign(window.__hand, { from: performance.now(), changed: [] }));
    await page.waitForFunction(
      (ms) => {
        const { from, changed } = window.__hand;
        return performance.now() - (changed.at(-1) ?? from) >= ms || performance.now() - from >= 3_000;
      },
      STILL,
      { polling: 100 },
    );
    await page.evaluate(() => Object.assign(window.__hand, { from: performance.now(), at: null, answered: 0, changed: [] }));
    const there = await press(page, step, size);
    await page.waitForFunction((ms) => performance.now() - (window.__hand.at ?? window.__hand.from) >= ms, WATCHED, { polling: 100 });
    const { at, answered, changed } = await page.evaluate(() => window.__hand);
    let still = at;
    for (const one of changed) if (one >= at && one - still <= STILL) still = one;
    all.push({ name: step[0], there: there && at !== null, answered, stands: Math.max(answered, still - at) });
  }
  return all;
}

/** Runs in the page before anything of the app: the light behind the glass is asked for as always, and no point of it is painted. */
function unlit() {
  for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext])
    if (kind)
      for (const call of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) kind.prototype[call] = function () {};
}

async function visit({ chromium, dist, recording, size, screen, line, wait, slow, query, profile, pressing, dark, again, updated }) {
  const server = await replay({ dist, recording, now: Date.now, wait });
  const browser = await openBrowser(chromium, { args: believes() });
  try {
    // They have seen the way around, so what is measured is the page itself.
    const storageState = {
      cookies: [],
      origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }],
    };
    const context = await browser.newContext({ ...SIZES[size], baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState });
    const page = await context.newPage();
    server.asVisitor(screen.visitor === true);
    const prices = livePrices(page, recording, Date.now);
    await prices.ready;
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
      cdp.on(end, ({ requestId, timestamp, encodedDataLength = 0 }) =>
        Object.assign(asked.get(requestId) ?? {}, { to: timestamp, bytes: encodedDataLength }),
      );
    if (dark) await page.addInitScript(unlit);
    await page.addInitScript(
      watch,
      screen.stands.map((one) => one.source),
    );
    if (again) {
      await page.goto(screen.path + (query ? `?${query}` : ''), { waitUntil: 'commit' });
      await page.waitForFunction(() => window.__stands, undefined, { timeout: 60_000 });
      // What a page keeps for the next visit it writes once it has come to rest.
      await page.waitForFunction((ms) => performance.now() - window.__stands >= ms, 4_000, { polling: 100 });
      await page.goto('about:blank');
      if (updated) await cdp.send('Network.clearBrowserCache');
      asked.clear();
    }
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
    if (!pressing && !profile) await page.waitForFunction(() => window.__there, undefined, { timeout: 10_000 }).catch(() => {});
    const [stands, there, first, largest] = await page.evaluate(() => [
      window.__stands,
      window.__there ?? Infinity,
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
    if (pressing) return { presses: await presses(page, prices, screen, size) };
    return { stands, there, first, largest, ...split(events, [...asked.values()], stands) };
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
  const lines = asked.map((one) => ({ url: one.url, bytes: one.bytes ?? 0, from: one.from * 1e6, to: (one.to ?? Infinity) * 1e6 }));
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
    list: lines
      .filter((one) => one.from < to)
      .map((one) => ({ ...one, from: (one.from - from) / 1000, to: one.to > to ? null : (one.to - from) / 1000 })),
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
  profile,
  pressing: process.argv.includes('--presses'),
  dark: process.argv.includes('--unlit'),
  again: process.argv.includes('--again'),
  updated: process.argv.includes('--updated'),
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
if (how.pressing) console.log(`${''.padEnd(34)}${'answers'.padStart(9)}${'stands'.padStart(9)}   each run`);
else
  console.log(
    ['', 'stands', 'all there', 'first paint', 'largest', ...NAMES]
      .map((one, i) => (i ? one.padStart(Math.max(9, one.length + 2)) : one.padEnd(18)))
      .join(''),
  );
for (const [size, screens] of Object.entries(SCREENS))
  for (const screen of screens) {
    if (!`${size} ${screen.name}`.includes(given('only', ''))) continue;
    const all = [];
    for (let run = 0; run < Number(given('runs', profile ? 1 : 5)); run++) all.push(await visit({ ...how, size, screen }));
    if (profile) continue;
    if (how.pressing) {
      (screen.presses ?? []).forEach(([name], i) => {
        const took = all.map((one) => one.presses[i]);
        const told = took.some((one) => !one.there)
          ? '  nothing to press'
          : [middle(took.map((one) => one.answered)), middle(took.map((one) => one.stands))]
              .map((n) => `${Math.round(n)}`.padStart(9))
              .join('') + `   ${took.map((one) => `${Math.round(one.answered)}/${Math.round(one.stands)}`).join(' ')}`;
        console.log(`${`${size} ${screen.name}: ${name}`.padEnd(34)}${told}`);
      });
      continue;
    }
    const cells = [
      middle(all.map((one) => one.stands)),
      middle(all.map((one) => one.there)),
      middle(all.map((one) => one.first)),
      middle(all.map((one) => one.largest)),
      ...NAMES.map((name) => middle(all.map((one) => one.took[name] ?? 0))),
    ];
    const names = ['stands', 'all there', 'first paint', 'largest', ...NAMES];
    console.log(
      `${`${size} ${screen.name}`.padEnd(18)}${cells.map((n, i) => `${Math.round(n)}`.padStart(Math.max(9, names[i].length + 2))).join('')}`,
    );
    if (process.argv.includes('--files'))
      for (const { url, bytes, from, to } of all[0].list)
        console.log(
          `  ${`${Math.round(from)}`.padStart(6)} ${(to === null ? 'later' : `${Math.round(to)}`).padStart(6)} ms ${`${bytes}`.padStart(8)} bytes  ${new URL(url).pathname.slice(0, 110)}`,
        );
  }
