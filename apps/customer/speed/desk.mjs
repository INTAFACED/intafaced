// What the desk asks of a computer while the market runs: 4, 8 or 16 charts open, prices coming in, and a hand that drags and zooms. It tells and stops
// nobody. The prices are made up and the same for every build, and the answers come from the recording, so nothing leaves this machine.
//
//   node apps/customer/speed/desk.mjs                                  this build, 8 and 16 charts
//   node apps/customer/speed/desk.mjs --dist before/dist --dist dist   two builds in turn, on one machine that is as busy for both
//   node apps/customer/speed/desk.mjs --charts 16 --where              which work it is, and with a build that has maps (--sourcemap) whose
//
// Needs a graphics chip: without one the processor paints, and the figures say nothing about a person's computer.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { believes, readRecording, replay } from './replay.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const all = (name) => process.argv.flatMap((one, i) => (one === `--${name}` ? [process.argv[i + 1]] : []));
const given = (name, otherwise) => all(name)[0] ?? otherwise;
const dists = all('dist').length ? all('dist') : [path.join(HERE, '..', 'dist')];
/** What a build is called in the list: its folder, or the one that holds `dist`. */
const called = (dist) => path.basename(path.basename(path.resolve(dist)) === 'dist' ? path.dirname(path.resolve(dist)) : dist);
const counts = given('charts', '8,16').split(',').map(Number);
const [WIDTH, HEIGHT, SHARP] = given('size', '1710x980x2').split('x').map(Number);
const runs = Number(given('runs', 3));
/** How hard the market runs. `calm` is an ordinary minute as it was recorded, `busy` four times that, `storm` every market ten times a second. */
const FEEDS = {
  calm: { every: 400, near: 0.5, far: 0.02, candles: 0.5, book: 0.8 },
  busy: { every: 100, near: 0.7, far: 0.06, candles: 0.35, book: 0.5 },
  storm: { every: 100, near: 1, far: 1, candles: 1, book: 1 },
};
/** Only these of the line's messages (`marks,candles,trades,book`), to see what each of them costs. */
const hears = given('hears', 'marks,candles,trades,book').split(',');
const feed = given('feed', 'busy');
const pace = FEEDS[feed];
const where = process.argv.includes('--where');
const SECONDS = Number(given('seconds', 4));
const middle = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];

// ---------------------------------------------------------------- the market

const recording = readRecording();
const opening = recording.live['marks||'].first[0].data.marks;
const openingOf = (market) => Number(opening[market] ?? opening[market.replace('USDC', 'PERP')] ?? 100);
const said = (price) => price.toFixed(price >= 1000 ? 1 : price >= 10 ? 3 : price >= 1 ? 4 : 6);
const MINUTE = 60_000;
const STEPS = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120, '4h': 240, '12h': 720, '1d': 1440, '1w': 10080 };
/** The same numbers in every run. */
function dice(seed) {
  let now = seed | 0;
  return () => {
    now = (now + 0x6d2b79f5) | 0;
    let t = Math.imul(now ^ (now >>> 15), 1 | now);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (word) => [...word].reduce((sum, letter) => (Math.imul(sum, 31) + letter.charCodeAt(0)) | 0, 7);
/** A whole history for any market and step: the recording holds it for a few. */
function candlesOf(market, step, limit, until) {
  const ms = (STEPS[step] ?? 60) * MINUTE;
  const last = Math.floor((until - 1) / ms);
  const [now, seed] = [openingOf(market), seedOf(market)];
  const level = (i) => 1 + 0.03 * Math.sin(i / 37 + seed) + 0.012 * Math.sin(i / 9) + 0.004 * (dice(i ^ seed)() - 0.5);
  const today = level(Math.floor(Date.now() / ms));
  return Array.from({ length: limit }, (_, at) => {
    const i = last - limit + 1 + at;
    const [o, c, roll] = [(now * level(i - 1)) / today, (now * level(i)) / today, dice(i + seed)];
    return {
      openAt: new Date(i * ms).toISOString(),
      openPrice: said(o),
      highPrice: said(Math.max(o, c) * (1 + roll() * 0.003)),
      lowPrice: said(Math.min(o, c) * (1 - roll() * 0.003)),
      closePrice: said(c),
      baseVolume: (100 + roll() * 900).toFixed(3),
    };
  });
}
const recorded = recording.answers;
const aCandleAnswer = Object.entries(recorded).find(([asked]) => /venue\/candles\?interval=/.test(asked))[1];
recording.answers = new Proxy(recorded, {
  get(answers, asked) {
    const url = /venue\/candles\?(.*)$/.exec(String(asked));
    if (!url) return answers[asked];
    const want = new URLSearchParams(url[1]);
    const until = Date.parse(want.get('before') ?? want.get('until') ?? want.get('to') ?? '') || Date.now() + 1;
    const value = candlesOf(want.get('symbol') ?? 'BTC-PERP', want.get('interval') ?? '1h', Number(want.get('limit') ?? 240), until);
    return { status: 200, body: { ...aCandleAnswer.body, asOf: new Date().toISOString(), value } };
  },
});

/** One open socket of the page, as far as this needs it: whole words both ways (RFC 6455). */
function socketOf(request, wire, hears) {
  const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  wire.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  wire.on('error', () => undefined);
  let rest = Buffer.alloc(0);
  wire.on('data', (more) => {
    rest = Buffer.concat([rest, more]);
    while (rest.length >= 2) {
      const short = rest[1] & 127;
      const from = short === 126 ? 4 : short === 127 ? 10 : 2;
      if (rest.length < from + 4) return;
      const long = short === 126 ? rest.readUInt16BE(2) : short === 127 ? Number(rest.readBigUInt64BE(2)) : short;
      if (rest.length < from + 4 + long) return;
      const word = Buffer.from(rest.subarray(from + 4, from + 4 + long)).map((one, i) => one ^ rest[from + (i % 4)]);
      if ((rest[0] & 15) === 8) return void wire.end();
      if ((rest[0] & 15) === 1) hears(word.toString());
      rest = rest.subarray(from + 4 + long);
    }
  });
  return (text) => {
    if (!wire.writable) return;
    const word = Buffer.from(text);
    const head = Buffer.alloc(word.length < 126 ? 2 : word.length < 65_536 ? 4 : 10);
    head[0] = 0x81;
    head[1] = word.length < 126 ? word.length : word.length < 65_536 ? 126 : 127;
    if (head.length === 4) head.writeUInt16BE(word.length, 2);
    if (head.length === 10) head.writeBigUInt64BE(BigInt(word.length), 2);
    wire.write(Buffer.concat([head, word]));
  };
}

/** The line. Every build hears the same prices in the same order, over a real socket, so that hearing them costs what it costs. */
function market(server) {
  let send = () => undefined;
  const heard = new Set();
  const names = Object.keys(opening);
  const prices = Object.fromEntries(names.map((one) => [one, Number(opening[one])]));
  const roll = dice(11);
  const priceOf = (name) => prices[name] ?? prices[name.replace('USDC', 'PERP')] ?? 100;
  const keyOf = (one) => [one.ch, one.market ?? '', one.interval ?? ''].join('|');
  const say = (message) => send(JSON.stringify(message));
  const saidOf = (some) => Object.fromEntries(some.map((one) => [one, said(prices[one])]));
  const tells = {
    marks: () => say({ ch: 'marks', data: { type: 'snapshot', at: Date.now(), marks: saidOf(names) } }),
    candles(name, step) {
      const ms = STEPS[step] * MINUTE;
      const [now, from] = [priceOf(name), openingOf(name)];
      const data = { type: 'candle', marketId: name, interval: step, t: Math.floor(Date.now() / ms) * ms, closed: false };
      const [h, l] = [said(Math.max(now, from) * 1.0005), said(Math.min(now, from) * 0.9995)];
      say({
        ch: 'candles',
        market: name,
        interval: step,
        data: { ...data, o: said(from), h, l, c: said(now), v: (100 + roll() * 50).toFixed(3) },
      });
    },
    trades(name) {
      const data = {
        type: 'trade',
        marketId: name,
        sequence: ++count,
        price: said(priceOf(name)),
        quantity: (roll() * 2).toFixed(4),
        kind: 'unknown',
      };
      say({
        ch: 'trades',
        market: name,
        data: { ...data, ts: new Date().toISOString(), tradeId: `9${count}`, side: roll() > 0.5 ? 'buy' : 'sell' },
      });
    },
    book(name) {
      const [now, step] = [priceOf(name), priceOf(name) >= 10_000 ? 1 : priceOf(name) * 0.0001];
      const side = (to) =>
        Array.from({ length: 20 }, (_, i) => [said(Math.round(now / step) * step + to * step * (i + 1)), (roll() * 20).toFixed(3)]);
      say({
        ch: 'book',
        market: name,
        data: { type: 'snapshot', marketId: name, sequence: Date.now() * 1000, bids: side(-1), asks: side(1) },
      });
    },
  };
  let count = 100;
  const tell = (key) => {
    const [kind, name, step] = key.split('|');
    tells[kind]?.(name, step);
  };
  /** Each at a moment of its own, as trades fall: what comes at once is drawn at once, and that would be too easy. */
  const beat = () => {
    const some = names.filter((_, i) => roll() < (i < 12 ? pace.near : pace.far));
    for (const one of some) prices[one] *= 1 + (roll() - 0.5) * 0.0004;
    if (heard.has('marks||') && hears.includes('marks'))
      say({ ch: 'marks', data: { type: 'update', at: Date.now(), marks: saidOf(some) } });
    for (const key of heard) {
      const kind = key.split('|')[0];
      if (kind === 'marks' || !hears.includes(kind) || roll() >= (kind === 'candles' ? pace.candles : pace.book)) continue;
      setTimeout(() => heard.has(key) && tell(key), roll() * pace.every);
    }
  };
  server.onLine((request, wire) => {
    heard.clear();
    send = socketOf(request, wire, (word) => {
      const asked = JSON.parse(word);
      const keys = (asked.channels ?? []).map(keyOf);
      if (asked.op === 'subscribe') {
        const results = asked.channels.map((one, i) => ({ i, ...one, ...(one.market && { symbol: one.market }), ok: true }));
        say({ op: 'ack', for: 'subscribe', id: asked.id, results, receivedAt: Date.now(), sentAt: Date.now() });
        for (const key of keys) heard.add(key);
        keys.forEach(tell);
      } else if (asked.op === 'resync') keys.forEach(tell);
      else if (asked.op === 'unsubscribe') for (const key of keys) heard.delete(key);
    });
  });
  let timer;
  return { runs: () => (timer = setInterval(beat, pace.every)), stops: () => clearInterval(timer) };
}

// ---------------------------------------------------------------- what the page does meanwhile

/**
 * How many instructions a process has run so far, which a Mac counts. Seconds of a processor grow when the machine is busy or puts the page on a slow core;
 * this doesn't, so two builds can be compared while others work. Elsewhere the column stays empty.
 */
const READS = `
import ctypes, struct, sys
lib = ctypes.CDLL('/usr/lib/libproc.dylib')
beat = (ctypes.c_uint32 * 2)()
ctypes.CDLL(None).mach_timebase_info(beat)
for line in sys.stdin:
    told = ctypes.create_string_buffer(512)
    # sys/resource.h: rusage_info_v4, a name of 16 bytes and then numbers: first ri_user_time and ri_system_time, 30th ri_instructions, 31st ri_cycles
    fine = lib.proc_pid_rusage(int(line), 4, told) == 0
    said = struct.unpack_from('<16s31Q', told)
    print(said[30], said[31], (said[1] + said[2]) * beat[0] / beat[1] / 1e9, flush=True) if fine else print(-1, 0, 0, flush=True)
`;
const counter =
  process.platform === 'darwin' ? spawn('/usr/bin/python3', ['-I', '-c', READS], { stdio: ['pipe', 'pipe', 'ignore'] }) : null;
const answers = [];
const UNTOLD = [-1, 0, 0];
if (counter) readline.createInterface({ input: counter.stdout }).on('line', (line) => answers.shift()?.(line.split(' ').map(Number)));
counter?.on('exit', () => answers.splice(0).forEach((done) => done(UNTOLD)));
/** Its instructions, the beats of the processor they took, and the seconds. */
const ranSoFar = (pid) =>
  counter && counter.exitCode === null
    ? new Promise((done) => {
        answers.push(done);
        counter.stdin.write(`${pid}\n`);
      })
    : UNTOLD;
/** The page's own process and the one that talks to the graphics chip. */
async function workOf(wire) {
  const { processInfo } = await wire.send('SystemInfo.getProcessInfo');
  const pages = processInfo.filter((one) => one.type === 'renderer').toSorted((a, b) => b.cpuTime - a.cpuTime);
  const chip = processInfo.find((one) => one.type === 'GPU');
  return Promise.all([pages[0], chip].map((one) => (one ? ranSoFar(one.id) : UNTOLD)));
}

const metricsOf = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((one) => [one.name, one.value]));
/** First what it costs, and then how it looks: counting frames makes the page draw sixty a second, also when nothing moves. */
async function during(page, cdp, hand) {
  const [before, ran, from] = [await metricsOf(cdp), await workOf(wire), performance.now()];
  await hand(from + SECONDS * 1000);
  const took = (performance.now() - from) / 1000;
  const [after, runs] = [await metricsOf(cdp), await workOf(wire)];
  const worked = (i) => (ran[i][0] < 0 || runs[i][0] < 0 ? NaN : (runs[i][0] - ran[i][0]) / took / 1e9);
  const share = (name) => ((after[name] - before[name]) / took) * 100;
  await page.evaluate(() => {
    window.speedFrames = [];
    let last = performance.now();
    const next = () => {
      if (!window.speedFrames) return;
      const now = performance.now();
      window.speedFrames.push(now - last);
      last = now;
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
  const began = performance.now();
  await hand(began + SECONDS * 500);
  const seconds = (performance.now() - began) / 1000;
  const frames = await page.evaluate(() => {
    const all = window.speedFrames;
    window.speedFrames = null;
    return all.slice(2);
  });
  return {
    busy: share('TaskDuration'),
    work: worked(0),
    chip: worked(1),
    clock: (runs[0][1] - ran[0][1]) / (runs[0][2] - ran[0][2]) / 1e9,
    running: share('ScriptDuration'),
    style: share('RecalcStyleDuration'),
    layout: share('LayoutDuration'),
    frames: frames.length / seconds,
    slowest: Math.max(...frames),
  };
}

const maps = new Map();
/** The line in our own code, where the build has its maps. */
function sourceOf(dist, url, line, column) {
  const file = path.join(dist, new URL(url).pathname);
  if (!maps.has(file))
    maps.set(file, fs.existsSync(`${file}.map`) ? new SourceMap(JSON.parse(fs.readFileSync(`${file}.map`, 'utf8'))) : null);
  const found = maps.get(file)?.findEntry(line, column);
  return found?.originalSource
    ? {
        file: found.originalSource.replace(/^.*?(apps|packages|node_modules)\//, '$1/').replace(/^.*node_modules\//, ''),
        line: found.originalLine + 1,
      }
    : null;
}
/** Whose time it was: each function's own, and everything that ran below it. */
function whose(dist, { nodes, samples, timeDeltas }) {
  const byId = new Map(nodes.map((one) => [one.id, one]));
  for (const one of nodes) for (const child of one.children ?? []) byId.get(child).parent = one;
  const nameOf = (one) => {
    if (one.named) return one.named;
    const { functionName, url, lineNumber, columnNumber } = one.callFrame;
    const at = url.startsWith('http') ? sourceOf(dist, url, lineNumber, columnNumber) : null;
    return (one.named = at ? `${at.file}:${at.line} ${functionName}` : functionName || '(no name)');
  };
  const [own, below] = [new Map(), new Map()];
  let sum = 0;
  samples.forEach((id, i) => {
    const ms = Math.max(0, timeDeltas[i + 1] ?? 0) / 1000;
    const at = byId.get(id);
    sum += ms;
    own.set(nameOf(at), (own.get(nameOf(at)) ?? 0) + ms);
    const seen = new Set();
    for (let one = at; one; one = one.parent) {
      if (!seen.has(nameOf(one))) below.set(nameOf(one), (below.get(nameOf(one)) ?? 0) + ms);
      seen.add(nameOf(one));
    }
  });
  const table = (title, list, many) => {
    console.log(`  ${title}`);
    const rows = [...list].filter(([name]) => !/^\((idle|root)\)$/.test(name)).sort(([, a], [, b]) => b - a);
    for (const [name, ms] of rows.slice(0, many)) console.log(`  ${((ms / sum) * 100).toFixed(2).padStart(7)}%  ${name}`);
  };
  table('its own time', own, Number(given('rows', 30)));
  table('with all that it called', below, Number(given('rows', 30)) * 2);
}
/** What the browser itself did, by name, each without what ran inside it. */
function traced(events, seconds) {
  const main = events.find(
    (one) =>
      one.name === 'thread_name' &&
      one.args.name === 'CrRendererMain' &&
      events.some((x) => x.pid === one.pid && x.name === 'UpdateLayoutTree'),
  );
  const list = events
    .filter((one) => one.ph === 'X' && one.pid === main?.pid && one.tid === main?.tid && one.tdur)
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const [stack, sum, times] = [[], new Map(), new Map()];
  for (const one of list) {
    times.set(one.name, (times.get(one.name) ?? 0) + 1);
    while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= one.ts) stack.pop();
    const above = stack.at(-1);
    if (above) sum.set(above.name, sum.get(above.name) - one.tdur);
    sum.set(one.name, (sum.get(one.name) ?? 0) + one.tdur);
    stack.push(one);
  }
  console.log('  what the browser did, and how often a second');
  for (const [name, us] of [...sum].sort(([, a], [, b]) => b - a).slice(0, Number(given('rows', 30))))
    console.log(`  ${(us / 1e4 / seconds).toFixed(2).padStart(7)}% ${(times.get(name) / seconds).toFixed(0).padStart(6)}  ${name}`);
}

const { chromium } = await import('@playwright/test');
// The whole browser and no headless shell: only that one uses the graphics chip. Its window never shows.
const browser = await chromium.launch({
  channel: given('channel', 'chromium'),
  headless: true,
  args: [...believes(), '--enable-gpu', '--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'), '--ignore-gpu-blocklist'],
});
const wire = await browser.newBrowserCDPSession();
const PLOT = '.chart .plot';

async function visit(dist, charts, shot) {
  const server = await replay({ dist, recording, now: Date.now, wait: 5 });
  const shown = [{ name: 'intafaced.next.around', value: 'seen' }];
  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: SHARP,
    baseURL: server.origin,
    locale: 'en-US',
    timezoneId: 'UTC',
    storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: shown }] },
  });
  try {
    const page = await context.newPage();
    const faults = [];
    page.on('pageerror', (error) => faults.push(error.message));
    const line = market(server);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
    const chip = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      const told = gl?.getExtension('WEBGL_debug_renderer_info');
      return told ? gl.getParameter(told.UNMASKED_RENDERER_WEBGL) : '';
    });
    if (!chip || /swiftshader|llvmpipe/i.test(chip))
      console.log(`No graphics chip (${chip || 'none'}): these figures say nothing about a person's computer.`);
    await page.addInitScript(() => {
      const look = setInterval(() => {
        const canvas = document.querySelector('.chart .plot canvas');
        if (!canvas || canvas.width < 50) return;
        const points = canvas.getContext('2d').getImageData(0, 0, canvas.width, Math.min(canvas.height, 900)).data;
        let lit = 0;
        for (let i = 3; i < points.length; i += 400) if (points[i] > 200) lit += 1;
        if (lit <= 30) return;
        window.speedFirst = performance.now();
        clearInterval(look);
      }, 16);
    });
    const open = async () => {
      await page.goto('/trade/futures', { waitUntil: 'commit' });
      await page.waitForFunction(() => window.speedFirst, null, { timeout: 90_000 });
      return page.evaluate(() => window.speedFirst);
    };
    await open();
    await sleep(2500);
    await page.goto('about:blank');
    const again = await open();
    await sleep(2500);
    await page.locator('button[data-charts]').first().click();
    await page.locator(`.countGrid button[aria-label="${charts} charts"]`).click();
    await sleep(4000);
    line.runs();
    await sleep(1000);
    const plots = await page.evaluate((plot) => {
      const all = [...document.querySelectorAll(plot)].map((one) => one.getBoundingClientRect()).filter((one) => one.height > 40);
      const { x, y, width, height } = all.toSorted((a, b) => b.width * b.height - a.width * a.height)[0];
      return { many: all.length, main: { x, y, width, height } };
    }, PLOT);
    if (plots.many < charts) throw Error(`${charts} charts were asked for and ${plots.many} stand there.`);
    const broken = await page.evaluate(() =>
      [...document.querySelectorAll('.box:not([hidden])')]
        .filter((one) => !one.querySelector('.panel') || one.querySelector('.boxBroken'))
        .map((one) => one.dataset.box),
    );
    if (broken.length) throw Error(`These panels don't stand: ${broken.join(', ')}.`);
    if (shot) await page.screenshot({ path: shot });
    const { x, y, width, height } = plots.main;
    const [cx, cy] = [x + width * 0.45, y + height * 0.42];
    const hands = {
      prices: async (until) => {
        // somebody is there: after eight seconds without a touch the desk takes its last picture (`next/live/last-picture-take.ts`)
        await page.keyboard.press('Shift');
        await sleep(until - performance.now());
      },
      dragging: async (until) => {
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        for (let i = 0; performance.now() < until; i++)
          await page.mouse.move(cx + Math.sin(i / 25) * width * 0.35, cy + Math.sin(i / 40) * height * 0.05);
        await page.mouse.up();
      },
      zooming: async (until) => {
        for (let i = 0; performance.now() < until; i++) await page.mouse.wheel(0, Math.sin(i / 30) > 0 ? 28 : -28);
      },
    };
    const phases = {};
    for (const [name, hand] of Object.entries(hands)) {
      if (!given('hand', name).split(',').includes(name)) continue;
      if (where) {
        console.log(`\n${charts} charts, ${name}`);
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await cdp.send('Profiler.start');
        phases[name] = await during(page, cdp, hand);
        whose(dist, (await cdp.send('Profiler.stop')).profile);
        const events = [];
        const keep = ({ value }) => events.push(...value);
        wire.on('Tracing.dataCollected', keep);
        const ended = new Promise((done) => wire.once('Tracing.tracingComplete', done));
        await wire.send('Tracing.start', {
          transferMode: 'ReportEvents',
          traceConfig: {
            includedCategories: ['devtools.timeline', 'blink', 'cc', 'v8', 'toplevel', 'disabled-by-default-devtools.timeline'],
          },
        });
        await hand(performance.now() + SECONDS * 1000);
        await wire.send('Tracing.end');
        await ended;
        wire.off('Tracing.dataCollected', keep);
        traced(events, SECONDS);
      } else phases[name] = await during(page, cdp, hand);
      await sleep(400);
    }
    line.stops();
    if (faults.length) console.log(`  the page fell over: ${faults.slice(0, 2).join(' | ')}`);
    return { again, phases };
  } finally {
    await context.close();
    await server.close();
  }
}

const results = new Map();
for (let run = 0; run < runs; run++)
  for (const charts of counts)
    // the other way round each time, so that neither build always has the quieter moment
    for (const dist of run % 2 ? dists.toReversed() : dists) {
      const key = `${charts}|${dist}`;
      const shot = given('pictures') && run === 0 ? path.join(given('pictures'), `${charts}-${dists.indexOf(dist)}.png`) : null;
      const one = await visit(path.resolve(dist), charts, shot);
      results.set(key, [...(results.get(key) ?? []), one]);
      if (process.argv.includes('--each')) console.log(run, key, JSON.stringify(one));
    }
await browser.close();
counter?.stdin.end();

console.log(
  `\n${WIDTH} x ${HEIGHT} x ${SHARP}, feed: ${feed}, medians of ${runs}. Shares are of one processor core: the page's main thread.\n` +
    `work, chip: billions of instructions a second of the page's process and of the one for the graphics chip; a busy machine doesn't change them.`,
);
console.log(
  ['', 'busy', 'work', 'chip', 'running', 'style', 'layout', 'frames/s', 'slowest', '  busy in each run']
    .map((one, i) => (i ? one.padStart(10) : one.padEnd(44)))
    .join(''),
);
for (const charts of counts)
  for (const name of ['prices', 'dragging', 'zooming'])
    for (const dist of dists) {
      const some = results
        .get(`${charts}|${dist}`)
        .map((one) => one.phases[name])
        .filter(Boolean);
      if (some.length === 0) continue;
      const of = (what, mark = '%') =>
        `${middle(some.map((one) => one[what])).toFixed(mark === '%' ? 1 : mark === '' && what !== 'frames' ? 3 : 0)}${mark}`.padStart(10);
      const title = `${charts} charts, ${name}${dists.length > 1 ? `, ${called(dist)}` : ''}`;
      console.log(
        `${title.padEnd(44)}${of('busy')}${of('work', '')}${of('chip', '')}${of('running')}${of('style')}${of('layout')}${of('frames', '')}${of('slowest', 'ms')}    ${some.map((one) => one.busy.toFixed(0)).join(' ')}`,
      );
    }
const kept = [...results.values()].flat().flatMap((one) => Object.values(one.phases).map((phase) => phase.frames));
if (kept.length && middle(kept) < 50)
  console.log(
    `Only ${middle(kept).toFixed(0)} frames a second: this machine couldn't keep up, and a picture that wasn't drawn costs nothing. Measure again when it is quieter.`,
  );
const clocks = [...results.values()]
  .flat()
  .flatMap((one) => Object.values(one.phases).map((phase) => phase.clock))
  .filter(Number.isFinite);
if (clocks.length)
  console.log(
    `The processor beat ${middle(clocks).toFixed(1)} billion times a second for the page. A new Mac with nothing else to do gets to 4, and busy falls as that rises.`,
  );
for (const charts of counts)
  for (const dist of dists)
    console.log(
      `first chart on a second visit, ${called(dist)}: ${results
        .get(`${charts}|${dist}`)
        .map((one) => `${Math.round(one.again)}`)
        .join(' ')} ms`,
    );
