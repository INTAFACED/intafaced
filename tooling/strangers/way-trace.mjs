#!/usr/bin/env node
// Throwaway: what the first way Home from the desk consists of, on this machine's real Google Chrome. One new browser per visitor, so nothing is warm.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DESK = '.summit .orderForm input';
const mid = (all) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];
const CATS = [
  'devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'blink', 'blink.user_timing', 'cc', 'viz', 'gpu', 'gpu.angle', 'skia',
  'skia.gpu', 'v8', 'benchmark', 'ipc', 'passwords', 'loading',
  // 'mojom' says which message a thread stands still for.
  'mojom', 'base', 'latencyInfo', '__metadata',
];
/** From the first moment on: every long task, and every picture, so that the desk's own pace can be told while Home is made ready behind it. */
const pace = () => {
  window.__tasks = []; window.__beats = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__tasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch {}
  let last = 0; const tick = (t) => { if (last) window.__beats.push([t, t - last]); last = t; if (!window.__calm) requestAnimationFrame(tick); }; requestAnimationFrame(tick);
};
const VARIANTS = {
  // How long each call into the graphics holds the page up, counted from the press.
  counted: () => {
    const all = (window.__gl = []);
    const wrap = (proto, name, only) => {
      const was = proto[name];
      if (typeof was !== 'function') return;
      proto[name] = function (...a) {
        const t = performance.now(), r = was.apply(this, a), ms = performance.now() - t;
        if (!only || only(a)) all.push([name + (typeof a[0] === 'string' && a[0].length < 40 ? `:${a[0]}` : ''), t, ms]);
        return r;
      };
    };
    wrap(HTMLCanvasElement.prototype, 'getContext');
    for (const n of Object.getOwnPropertyNames(WebGL2RenderingContext.prototype)) {
      const d = Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, n);
      if (typeof d.value === 'function' && n !== 'constructor') wrap(WebGL2RenderingContext.prototype, n);
    }
    for (const n of ['getExtension', 'getParameter']) if (Object.hasOwn(WebGLRenderingContext.prototype, n)) wrap(WebGLRenderingContext.prototype, n);
  },
  'no liquid': () => {
    const was = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...a) {
      return kind === 'webgl2' ? null : was.call(this, kind, ...a);
    };
  },
  'no blur': () => {
    addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = '*, *::before, *::after { backdrop-filter: none !important; }';
      document.head.append(s);
    });
  },
};
const listen = () => {
  window.__way = [];
  const over = [...document.body.children].find((e) => e.querySelector(':scope > canvas') && e.style.zIndex === '100');
  let cur = null;
  addEventListener('pointerdown', (e) => {
    const me = (cur = { p: e.timeStamp, f: [], long: [] });
    performance.mark('way:press', { startTime: e.timeStamp });
    window.__way.push(me);
    const tick = (now) => {
      me.f.push(now);
      if (now - me.p < 15_000 && !(me.end && now - me.end > 1200)) requestAnimationFrame(tick);
      else me.done = true;
    };
    requestAnimationFrame(tick);
  }, true);
  try {
    new PerformanceObserver((list) => {
      for (const one of list.getEntries()) cur?.long.push([Math.round(one.startTime - cur.p), Math.round(one.duration)]);
    }).observe({ type: 'long-animation-frame' });
  } catch {}
  new MutationObserver(() => {
    if (over.hidden && cur?.start && !cur.end) { cur.end = performance.now(); performance.mark('way:end'); }
    else if (!over.hidden && cur && !cur.start) { cur.start = performance.now(); performance.mark('way:start'); }
  }).observe(over, { attributes: true, attributeFilter: ['hidden'] });
};
const read = (page) => page.evaluate(() => {
  const { p, f, start, end, long } = window.__way.at(-1), r = Math.round;
  const during = [p, ...f.filter((t) => t > p && t <= end + 60)];
  return {
    starts: r(start - p), rests: r(end - p),
    // every picture of it, counted from the press: [when, how long the one before stood]
    pictures: during.slice(1).map((t, i) => [r(t - p), r(t - during[i])]),
    longestAfter: r(Math.max(0, ...f.map((t, i) => (i && t > end && t < end + 1000 ? t - f[i - 1] : 0)))),
    long: long.filter(([at]) => at < r(end - p) + 1000).slice(0, 8),
    ...(window.__gl ? { gl: window.__gl.filter(([, t, ms]) => t >= p && t < end + 300 && ms >= 0.8).map(([n, t, ms]) => [n, r(t - p), r(ms * 10) / 10]),
      glAll: r(window.__gl.filter(([, t]) => t >= p && t < end).reduce((n, [, , ms]) => n + ms, 0)),
      glBefore: window.__gl.filter(([n, t]) => t < p && n.startsWith('getContext:webgl')).length } : {}),
  };
});
const press = async (page, x, y) => {
  await page.mouse.move(x, y);
  await wait(120);
  await page.mouse.down();
  await page.mouse.up();
  // Nothing of ours may run in the page until it is over: asking it whether it is done costs it 9 ms.
  await wait(2600);
  for (let i = 0; i < 40 && !(await page.evaluate(() => window.__way.at(-1)?.done)); i++) await wait(250);
  return read(page);
};

// ---------------------------------------------------------------- the trace
/** Self time by name on each thread between two moments. */
function told(file, log, name) {
  const { traceEvents: all } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const threads = new Map(), procs = new Map();
  for (const e of all) if (e.ph === 'M') {
    if (e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name);
    if (e.name === 'process_name') procs.set(e.pid, e.args.name);
  }
  const mark = (n) => all.findLast((e) => e.name === n && (e.cat ?? '').includes('user_timing'));
  const pressed = mark('way:press'), start = mark('way:start'), end = mark('way:end');
  if (!start || !end) return log(`TRACE ${name} no marks`);
  const page = start.pid, main = `${start.pid}:${start.tid}`;
  // a mark with a start time of its own is written with that time
  const p = pressed?.args?.data?.startTime !== undefined && start.args?.data?.startTime !== undefined
    ? start.ts - (start.args.data.startTime - pressed.args.data.startTime) * 1000 : pressed.ts;
  const frames = all.filter((e) => e.pid === page && e.name === 'FireAnimationFrame' && e.ts > p && e.ts < end.ts + 400_000).map((e) => e.ts);
  const beats = [p, ...new Set(frames.map((t) => Math.round(t / 1500) * 1500))].filter((t, i, a) => !i || t - a[i - 1] > 4000);
  let worst = [p, end.ts], long = 0;
  const gaps = beats.slice(1).map((t, i) => [beats[i], t]).filter(([a]) => a < end.ts);
  for (const g of gaps.slice(1)) if (g[1] - g[0] > long) { long = g[1] - g[0]; worst = g; }
  const ms = (us) => Math.round(us / 100) / 10;
  log(`TRACE ${name} pictures ${JSON.stringify(gaps.map(([a, b]) => [ms(a - p), ms(b - a)]))}`);
  const spans = { 'press to first picture': gaps[0] ?? [p, start.ts], 'longest picture': worst, 'whole fold': [p, end.ts] };
  const by = new Map();
  const open = new Map();
  for (const e of all.filter((x) => x.ph === 'X' || x.ph === 'B' || x.ph === 'E').sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0))) {
    const k = `${e.pid}:${e.tid}`;
    if (e.ph === 'B') (open.get(k) ?? open.set(k, []).get(k)).push(e);
    else if (e.ph === 'E') {
      const b = open.get(k)?.pop();
      if (b) (by.get(k) ?? by.set(k, []).get(k)).push({ ...b, dur: e.ts - b.ts });
    } else (by.get(k) ?? by.set(k, []).get(k)).push(e);
  }
  const label = (e) => {
    const d = e.args?.data ?? e.args ?? {};
    if (e.name === 'FunctionCall') return `FunctionCall ${d.functionName ?? ''}@${String(d.url ?? '').split('/').at(-1)?.slice(0, 24)}`;
    if (e.name === 'EventDispatch') return `EventDispatch ${d.type}`;
    if (/RunTask$|ThreadControllerImpl::RunTask/.test(e.name)) return `RunTask ${e.args?.src_func ?? ''}`;
    if (/ReceiveMojo|Mojo/.test(e.name) || e.name.startsWith('Receive ')) return `${e.name} ${e.args?.mojo_interface_tag ?? e.args?.interface_name ?? ''}`.trim();
    return e.name;
  };
  for (const [what, [a, b]] of Object.entries(spans)) {
    log(`TRACE ${name} == ${what}: ${ms(a - p)}..${ms(b - p)} ms`);
    const rows = [];
    for (const [k, evs] of by) {
      const [pid] = k.split(':'), who = `${procs.get(+pid) ?? pid}/${threads.get(k) ?? k}`;
      const sel = evs.filter((e) => e.ts < b && e.ts + (e.dur ?? 0) > a).sort((x, y) => x.ts - y.ts || y.dur - x.dur);
      if (!sel.length) continue;
      const self = new Map(), stack = [];
      let busy = 0;
      const cut = (e) => Math.max(0, Math.min(b, e.ts + (e.dur ?? 0)) - Math.max(a, e.ts));
      const add = (n, v) => self.set(n, (self.get(n) ?? 0) + v);
      for (const e of sel) {
        while (stack.length && stack.at(-1).ts + stack.at(-1).dur <= e.ts) stack.pop();
        const c = cut(e);
        if (stack.length) add(stack.at(-1).label, -c); else busy += c;
        const l = label(e);
        add(l, c);
        stack.push({ ts: e.ts, dur: e.dur ?? 0, label: l });
      }
      rows.push([who, k, busy, [...self].filter(([, v]) => v > 700).sort((x, y) => y[1] - x[1]).slice(0, k === main ? 30 : 12)]);
    }
    const most = rows.filter(([, k, busy]) => k === main || busy > 6000).sort((x, y) => (y[1] === main) - (x[1] === main) || y[2] - x[2]).slice(0, 12);
    for (const [who, k, busy, list] of most)
      log(`TRACE ${name} ${what} | ${k === main ? 'THE PAGE ' : ''}${who} busy ${ms(busy)}: ${list.map(([n, v]) => `${n} ${ms(v)}`).join('; ')}`);
  }
  // The largest pieces on the page as they lie in one another.
  const evs = (by.get(main) ?? []).filter((e) => e.ts < end.ts && e.ts + (e.dur ?? 0) > p && e.dur > 4000).sort((x, y) => x.ts - y.ts || y.dur - x.dur);
  const stack = [];
  for (const e of evs) {
    while (stack.length && stack.at(-1) <= e.ts) stack.pop();
    log(`TRACE ${name} line ${'  '.repeat(stack.length)}${ms(e.ts - p)} +${ms(e.dur)} ${label(e)}`);
    stack.push(e.ts + e.dur);
  }
}

/** What held the desk's page and the graphics process up while nobody did anything. */
function quiet(file, log, name) {
  const { traceEvents: all } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const threads = new Map(), procs = new Map();
  for (const e of all) if (e.ph === 'M') {
    if (e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name);
    if (e.name === 'process_name') procs.set(e.pid, e.args.name);
  }
  const mark = all.findLast((e) => e.name === 'idle:stood' && (e.cat ?? '').includes('user_timing'));
  if (!mark) return log(`TRACE ${name} no mark`);
  const main = `${mark.pid}:${mark.tid}`, from = mark.ts, ms = (us) => Math.round(us / 100) / 10;
  const by = new Map(), open = new Map(), put = (k, e) => (by.get(k) ?? by.set(k, []).get(k)).push(e);
  for (const e of all.filter((x) => x.ph === 'X' || x.ph === 'B' || x.ph === 'E').sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0))) {
    const k = `${e.pid}:${e.tid}`;
    if (e.ph === 'B') (open.get(k) ?? open.set(k, []).get(k)).push(e);
    else if (e.ph === 'E') { const b = open.get(k)?.pop(); if (b) put(k, { ...b, dur: e.ts - b.ts }); }
    else put(k, e);
  }
  const text = (e) => { const d = e.args?.data ?? e.args ?? {}; return `${e.name} ${d.functionName ?? d.type ?? e.args?.src_func ?? d.mojo_interface_tag ?? d.interface_name ?? d.name ?? ''}`.trim().slice(0, 90); };
  for (const [k, evs] of by) {
    const who = `${procs.get(+k.split(':')[0])}/${threads.get(k)}`, page = k === main;
    if (!page && !/CrGpuMain|VizCompositor|Compositor$/.test(who)) continue;
    const big = evs.filter((e) => e.dur > (page ? 25_000 : 25_000)).sort((x, y) => x.ts - y.ts || y.dur - x.dur), stack = [];
    for (const e of big.slice(0, page ? 120 : 60)) {
      while (stack.length && stack.at(-1) <= e.ts) stack.pop();
      if (stack.length < 9) log(`TRACE ${name} quiet ${page ? 'THE PAGE' : who} ${'  '.repeat(stack.length)}${ms(e.ts - from)} +${ms(e.dur)} ${text(e)}`);
      stack.push(e.ts + e.dur);
    }
  }
}

async function main() {
  const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
  const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')), out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  const url = state.customerUrl, log = console.log;
  let first = true;
  const page_ = path.join(process.cwd(), 'apps', 'customer', 'dist');
  const serve = (build) => fs.copyFileSync(path.join(page_, `index-${build}.html`), path.join(page_, 'index.html'));
  const visitor = async ({ build = 'new', width = 1536, height = 730, variant, trace, name, again = 0, idleFor = 5000, idleTrace }) => {
    serve(build);
    const browser = await chromium.launch({
      channel: 'chrome', headless: false, ignoreDefaultArgs: ['--hide-scrollbars', '--disable-gpu'],
      args: ['--disable-backgrounding-occluded-windows', '--window-position=0,0', '--window-size=1536,900'],
    });
    try {
      if (first) {
        first = false;
        const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
        log(`WAY machine ${process.platform} ${process.arch} Chrome ${browser.version()} ${gpu.auxAttributes?.glRenderer} ${JSON.stringify(gpu.featureStatus)}`);
      }
      const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage();
      await page.addInitScript(pace);
      if (variant) await page.addInitScript(VARIANTS[variant]);
      await page.goto(`${url}/trade/futures`, { waitUntil: 'domcontentloaded' });
      await page.locator(`${DESK}:visible`).first().waitFor({ timeout: 60_000 });
      const stood = await page.evaluate(() => performance.now());
      const idleFile = path.join(out, `${name}-idle.json`);
      if (idleTrace) { await browser.startTracing(page, { path: idleFile, categories: CATS }); await page.evaluate((s) => performance.mark('idle:stood', { startTime: s }), stood); }
      await wait(idleFor);
      if (idleTrace) { await browser.stopTracing(); try { quiet(idleFile, log, name); } catch (why) { log(`TRACE ${name} failed ${why?.stack}`); } }
      const rest = await page.evaluate((from) => {
        window.__calm = true;
        const ink = document.querySelector('canvas.pool'), b = window.__beats.filter(([t]) => t > from + 1000).map(([, ms]) => ms).sort((x, y) => x - y);
        return { ready: ink ? `${ink.width}x${ink.height}` : 'no Home', longTasks: window.__tasks.filter(([t]) => t > from + 1000).map(([t, ms]) => [Math.round(t - from), ms]),
          pictures: b.length, over50: b.filter((x) => x > 50).length, longest: Math.round(b.at(-1) ?? 0) };
      }, stood);
      log(`IDLE ${name} ${JSON.stringify(rest)}`);
      await page.evaluate(listen);
      const file = path.join(out, `${name}.json`);
      if (trace) { await browser.startTracing(page, { path: file, categories: CATS }); await wait(600); }
      const got = await press(page, 40, 16);
      if (trace) { await browser.stopTracing(); }
      log(`WAY ${width}x${height} ${name} ${JSON.stringify(got)}`);
      if (trace) try { told(file, log, name); } catch (why) { log(`TRACE ${name} failed ${why?.stack}`); }
      if (trace) await wait(1500), await page.screenshot({ path: path.join(out, `${name}.png`) }).catch(() => undefined);
      for (let i = 0; i < again; i++) {
        const b = await page.locator('.glass .door').boundingBox();
        await press(page, b.x + b.width / 2, b.y + b.height / 2);
        await wait(500);
        log(`WAY ${width}x${height} ${name} later ${i + 1} ${JSON.stringify(await press(page, 40, 16))}`);
        await wait(500);
      }
      return got;
    } finally { await browser.close().catch(() => undefined); }
  };
  const worstOf = (g) => Math.max(...g.pictures.map(([, ms]) => ms));
  const many = async (n, how) => {
    const all = [];
    for (let i = 0; i < n; i++) try { all.push(await visitor({ ...how, name: `${how.name}-${i + 1}` })); } catch (why) { log(`WAY ${how.name}-${i + 1} failed ${String(why).slice(0, 300)}`); }
    if (all.length) log(`SUM ${how.name}: rests ${mid(all.map((x) => x.rests))}, first picture ${mid(all.map((x) => x.pictures[0]?.[1] ?? 0))}, longest after it ${mid(all.map((x) => Math.max(0, ...x.pictures.slice(1).map(([, ms]) => ms))))}, longest of all ${all.map(worstOf)}`);
  };
  // Parts run side by side on machines of their own; each has its own untouched visitors to compare with.
  const PARTS = {
    // In turns, on one machine: the app as it is on main, and with the change.
    ab: async () => { for (let i = 1; i <= 4; i++) for (const build of ['base', 'new']) await one(build, i, i === 1 ? { again: 1 } : {}); sum(); },
    wide: async () => { for (let i = 1; i <= 3; i++) for (const build of ['base', 'new']) await one(build, i, { width: 1920, height: 950 }); sum(); },
    idle: async () => { for (const [build, i] of [['base', 'q1'], ['new', 'q1'], ['base', 'q2'], ['new', 'q2']]) await one(build, i, { idleTrace: true }); sum(); },
    traced: async () => { await one('base', 't', { trace: true }); await one('new', 't1', { trace: true }); await one('new', 't2', { trace: true }); sum(); },
  };
  const sets = { base: [], new: [] };
  const one = async (build, i, how = {}) => { try { sets[build].push(await visitor({ build, name: `${build}-${i}`, ...how })); } catch (why) { log(`WAY ${build}-${i} failed ${String(why).slice(0, 300)}`); } };
  const sum = () => { for (const [build, all] of Object.entries(sets)) if (all.length) { const later = all.map((x) => Math.max(0, ...x.pictures.slice(1).map(([, ms]) => ms)));
    log(`SUM ${build}: press to rest ${mid(all.map((x) => x.rests))}; press to first picture ${mid(all.map((x) => x.pictures[0]?.[1] ?? 0))} of ${all.map((x) => x.pictures[0]?.[1])}; longest picture of the fold ${mid(later)} of ${later}`); } };
  await visitor({ build: 'base', name: 'cold', idleFor: 2500 }).catch((why) => log(`WAY cold failed ${String(why).slice(0, 200)}`));
  for (const part of process.argv[3].split(',')) await PARTS[part]();
}
main().catch((why) => { console.error(why?.stack ?? String(why)); process.exit(1); });
