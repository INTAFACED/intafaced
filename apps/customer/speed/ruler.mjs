#!/usr/bin/env node
/**
 * Counts what the app asks of a person's browser, on the build in `dist`: what it loads, how often it draws and lays out, and how many of its functions
 * run, until each screen stands, for each press and for each second of live prices. It counts and never times: the page's clock moves one frame at a time and
 * every answer comes from the recording in a fixed order, so a slow machine and a fast one say the same.
 *
 *   node apps/customer/speed/ruler.mjs                     a table (build first: pnpm --filter @intafaced/customer build)
 *     --dist <folder>       another build            --only <words>        only screens whose name holds them, such as "phone home"
 *     --runs <n>            so often, and says where two runs differ
 *     --json <file>         the figures as data      --against <file>      that table beside this one
 *     --pictures <folder>   a picture of every screen and after every press; two builds that look the same give the same pictures
 *     --liquid              the pictures with the liquid behind the glass, which moves by itself: for the eye, not to compare
 *     --most <n>            the functions that ran most often (names need an unminified build: LOCAL_STACK_FAST_FRONT=1)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { livePrices, openBrowser, readRecording, replay } from './replay.mjs';
import { press, SCREENS, SIZES } from './screens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRAME = 16;
/** The screens' own later work (files fetched ahead, the desk built behind Home) belongs to no press: it is waited for first. */
const LATER = 9_000;
const PRESS = 1_600;
/** While nothing happens the clock may take several frames at once. */
const MOST_FRAMES = 16;
/** Nobody looks, so a frame need not wait for a screen. */
const LAUNCH = { args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] };

/** Runs in the page before anything of the app. */
function inPage(painted) {
  // Without a graphics card a background of light takes longer to paint than all that is counted. Nobody looks, so its last call stays away.
  if (!painted)
    for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext])
      if (kind) for (const call of ['drawArrays', 'drawElements']) kind.prototype[call] = function () {};

  const [frame, later] = [requestAnimationFrame.bind(window), setTimeout.bind(window)];
  const counted = { commits: 0, renders: 0, who: {} };
  const COMPONENTS = new Set([0, 1, 11, 14, 15]);
  const nameOf = ({ type }) => type?.displayName ?? type?.name ?? type?.render?.name ?? type?.type?.name ?? '';
  const walk = (root) => {
    const stack = [root];
    for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
      const before = fiber.alternate;
      if (COMPONENTS.has(fiber.tag) && fiber.flags & 1) {
        counted.renders++;
        const name = nameOf(fiber);
        counted.who[name] = (counted.who[name] ?? 0) + 1;
      }
      if (!before || before.child !== fiber.child) for (let child = fiber.child; child; child = child.sibling) stack.push(child);
    }
  };
  // React tells this hook of every drawing, in a finished build too: it is what its own developer tools listen to.
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(),
    supportsFiber: true,
    checkDCE() {},
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_, root) {
      counted.commits++;
      walk(root.current);
    },
  };
  window.__ruler = {
    counted,
    take() {
      const now = { ...counted, who: counted.who };
      Object.assign(counted, { commits: 0, renders: 0, who: {} });
      return now;
    },
    settle: () => new Promise((done) => frame(() => later(() => later(() => done(counted.commits), 0), 0))),
  };
}

const sum = (all, of) => all.reduce((total, one) => total + of(one), 0);
const kB = (n) => Math.round(n / 100) / 10;

async function openScreen({ browser, server, recording, size, screen, pictures, liquid, clock: moment }) {
  const from = recording.at;
  // They have seen the way around, so what is measured is the page itself.
  const storageState = {
    cookies: [],
    origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }],
  };
  const context = await browser.newContext({ ...SIZES[size], baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const failed = [];
  page.on('pageerror', (error) => failed.push(String(error.message).split('\n')[0].slice(0, 160)));
  const now = () => moment.now;
  const prices = livePrices(page, recording, now);
  await prices.ready;
  await page.addInitScript(inPage, !!liquid);
  await page.clock.install({ time: from - 1000 });
  await page.clock.pauseAt(from);
  const cdp = await context.newCDPSession(page);
  const flying = new Map();
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => /^https?:/.test(request.url) && flying.set(requestId, request.url));
  cdp.on('Network.loadingFinished', ({ requestId }) => flying.delete(requestId));
  cdp.on('Network.loadingFailed', ({ requestId }) => flying.delete(requestId));
  await Promise.all([cdp.send('Network.enable'), cdp.send('Performance.enable'), cdp.send('Profiler.enable')]);
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });

  server.asVisitor(screen.visitor === true);
  server.told.length = server.held.length = 0;
  let seen = '';
  /** Until nothing moves by itself: no file on its way and nothing drawn. After something did, only two looks in a row that find nothing say so. */
  const still = async () => {
    for (let same = 0, wanted = 1, turns = 0, idle = 0; same < wanted && turns < 400; turns++) {
      const drawn = await page.evaluate(() => window.__ruler?.settle() ?? -1).catch(() => -2);
      const say = `${drawn} ${server.told.length} ${server.held.length}`;
      if (say === seen && flying.size <= server.held.length) same++;
      else [same, wanted, idle] = [0, 2, say === seen ? idle + 1 : 0];
      seen = say;
      // A worker's own file is asked for by the page and arrives at the worker: the page never hears that it came.
      if (idle > 25) for (const [id, address] of flying) if (!address.includes('/api/')) flying.delete(id);
    }
  };
  const go = async (ms, until) => {
    let frames = 1;
    for (const end = moment.now + ms; moment.now < end;) {
      const took = Math.min(FRAME * frames, end - moment.now);
      moment.now += took;
      const was = seen;
      await page.clock.runFor(took);
      await still();
      frames = seen === was && !until ? Math.min(frames * 2, MOST_FRAMES) : 1;
      for (let waits = server.held.length; waits > 0; waits--) {
        server.letGo();
        // The answer has to come through first: it changes what is seen only once it is there.
        seen = '';
        await still();
      }
      if (until && (await until())) return true;
    }
    return false;
  };
  let before = 0;
  const take = async () => {
    const [{ result }, { metrics }, drawn] = await Promise.all([
      cdp.send('Profiler.takePreciseCoverage'),
      cdp.send('Performance.getMetrics'),
      page.evaluate(() => window.__ruler.take()),
    ]);
    const metric = (name) => metrics.find((one) => one.name === name)?.value ?? 0;
    const ours = result.filter((one) => one.url.startsWith(server.origin));
    const at = metric('LayoutCount');
    const told = server.told.splice(0);
    const files = told.filter((one) => one.kind === 'file');
    const answers = told.filter((one) => one.kind === 'answer');
    const script = files.filter((one) => one.name.endsWith('.js'));
    const ran = ours.flatMap((one) =>
      one.functions.map((f) => ({
        file: one.url.split('/').pop(),
        name: f.functionName,
        at: f.ranges[0].startOffset,
        ran: f.ranges[0].count,
      })),
    );
    const now = {
      files: files.length,
      fileKB: kB(sum(files, (one) => one.line)),
      scriptKB: kB(sum(script, (one) => one.raw)),
      questions: sum(answers, (one) => one.parts.length),
      requests: answers.length,
      answerKB: kB(sum(answers, (one) => one.line)),
      dataKB: kB(sum(answers, (one) => one.raw)),
      calls: Math.round(sum(ran, (one) => one.ran) / 100) / 10,
      draws: drawn.commits,
      renders: drawn.renders,
      layouts: at - before,
    };
    before = at;
    return Object.defineProperties(now, { ran: { value: ran }, who: { value: drawn.who }, told: { value: told } });
  };
  const picture = async (name) => {
    if (!pictures) return;
    const file = path.join(pictures, `${size} ${screen.name} ${name}.png`.replace(/[^\w.-]+/g, '-'));
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  };

  const rows = [];
  const add = (what, figures, more) => rows.push({ size, screen: screen.name, what, figures, ...more });
  await page.goto(screen.path, { waitUntil: 'commit' });
  await still();
  const words = () => page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  let text = '';
  const stood = await go(6_000, async () => ((text = await words()), screen.stands.every((one) => one.test(text))));
  add('stands', await take(), {
    after: moment.now - from,
    ...(stood ? {} : { fault: `never on the screen: ${screen.stands.filter((one) => !one.test(text)).join(' ')}` }),
  });
  await go(LATER);
  await picture('0 opened');
  add('later', await take());
  if (screen.live) {
    const [marks, book, candles, trades] = [3, 2, 1, 1];
    for (let second = 0; second < screen.live; second++) {
      for (let part = 0; part < 4; part++) {
        if (part < marks) prices.next('marks');
        if (part < book) prices.next('book');
        if (part < candles && second % 2 === 0) prices.next('candles');
        if (part < trades) prices.next('trades');
        await go(240);
      }
    }
    add(`${screen.live} seconds of live prices`, await take());
  }
  let n = 0;
  for (const step of screen.presses ?? []) {
    n++;
    const there = await press(page, step, size);
    await go(PRESS);
    await picture(`${n} ${step[0]}`);
    add(step[0], await take(), there ? {} : { fault: 'nothing to press' });
  }
  if (failed.length) rows.at(-1).broke = [...new Set(failed)];
  await context.close();
  return rows;
}

/** Counts every screen once, several side by side: the clock stands still between two frames, so they can't disturb each other. */
export async function count({
  dist,
  only = '',
  pictures,
  liquid,
  recording,
  launch = LAUNCH,
  say = () => {},
  beside = Math.min(4, os.availableParallelism()),
}) {
  const { chromium } = await import('@playwright/test');
  if (pictures) fs.mkdirSync(pictures, { recursive: true });
  const wanted = Object.entries(SCREENS).flatMap(([size, screens]) => screens.map((screen) => ({ size, screen })));
  const jobs = wanted.filter(({ size, screen }) => `${size} ${screen.name}`.includes(only));
  const rows = jobs.map(() => []);
  const missing = new Map();
  // The longest first, so that the last machine half isn't busy with one of them alone.
  const queue = jobs.map((_, i) => i).sort((a, b) => (jobs[b].screen.presses?.length ?? 0) - (jobs[a].screen.presses?.length ?? 0));
  const work = async () => {
    const browser = await openBrowser(chromium, launch);
    try {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        const { size, screen } = jobs[i];
        const began = Date.now();
        const clock = { now: recording.at };
        const server = await replay({ dist, recording, now: () => clock.now });
        try {
          rows[i] = await openScreen({ browser, server, recording, size, screen, pictures, liquid, clock });
          for (const [part, times] of server.missing) missing.set(part, (missing.get(part) ?? 0) + times);
          say(`${size} ${screen.name}: ${((Date.now() - began) / 1000).toFixed(1)} s`);
        } finally {
          await server.close();
        }
      }
    } finally {
      await browser.close();
    }
  };
  await Promise.all(Array.from({ length: Math.min(beside, jobs.length) }, work));
  return { rows: rows.flat(), missing };
}

const COLUMNS = ['files', 'fileKB', 'scriptKB', 'requests', 'questions', 'answerKB', 'dataKB', 'calls', 'draws', 'renders', 'layouts'];
export const keyOf = ({ size, screen, what }) => `${size} ${screen}: ${what}`;
export function table(rows, against) {
  const wide = Math.max(...rows.map((row) => keyOf(row).length)) + 2;
  const cell = (now, was) => (was === undefined || was === now ? `${now}` : `${was}→${now}`);
  const lines = rows.map((row) => {
    const was = against?.[keyOf(row)];
    const all = COLUMNS.map((name) => cell(row.figures[name], was?.[name]).padStart(was ? 14 : 9));
    return `${keyOf(row).padEnd(wide)}${all.join(' ')}${row.fault ? `  ! ${row.fault}` : ''}${row.broke ? `  ! ${row.broke.join(' | ')}` : ''}`;
  });
  const head = COLUMNS.map((name) => (name === 'calls' ? 'calls/1000' : name).padStart(against ? 14 : 9)).join(' ');
  return [`${''.padEnd(wide)}${head}`, ...lines].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const given = (name) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? undefined : process.argv[at + 1];
  };
  const recording = readRecording(given('recording'));
  const dist = path.resolve(given('dist') ?? path.join(HERE, '..', 'dist'));
  const all = [];
  for (let run = 1; run <= Number(given('runs') ?? 1); run++)
    all.push(
      await count({
        dist,
        recording,
        only: given('only'),
        pictures: run === 1 ? given('pictures') : undefined,
        liquid: process.argv.includes('--liquid'),
        say: (words) => console.error(words),
      }),
    );
  const [first, ...others] = all;
  const figures = Object.fromEntries(first.rows.map((row) => [keyOf(row), row.figures]));
  const against = given('against') && JSON.parse(fs.readFileSync(given('against'), 'utf8'));
  console.log(table(first.rows, against));
  for (const [i, other] of others.entries())
    for (const row of other.rows)
      for (const name of COLUMNS) {
        const [a, b] = [figures[keyOf(row)]?.[name], row.figures[name]];
        if (a !== b) console.log(`run ${i + 2} differs: ${keyOf(row)}: ${name} ${a} and ${b}`);
      }
  if (first.missing.size)
    console.log(`\nnot in the recording:\n${[...first.missing].map(([part, times]) => `${times}× ${part.slice(0, 220)}`).join('\n')}`);
  if (given('most')) {
    for (const row of first.rows) {
      const top = row.figures.ran.sort((a, b) => b.ran - a.ran).slice(0, Number(given('most')));
      console.log(
        `\n${keyOf(row)}\n  ran: ${top.map((one) => `${one.name || '(no name)'}@${one.file.replace(/-[\w-]{8}\.js$/, '')}:${one.at} ${one.ran}`).join(', ')}`,
      );
      const who = Object.entries(row.figures.who)
        .sort((a, b) => b[1] - a[1])
        .slice(0, Number(given('most')));
      if (who.length) console.log(`  drew: ${who.map(([name, times]) => `${name || '(no name)'} ${times}`).join(', ')}`);
    }
  }
  if (given('json')) fs.writeFileSync(given('json'), JSON.stringify(figures, null, 1));
}
