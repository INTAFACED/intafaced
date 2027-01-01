// How much of a processor a page that is left open uses, by process and by kind of work. Prices arrive as they were recorded: in the same bursts, at the same pace.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { believes, openBrowser, readRecording, replay } from '../replay.mjs';
import { SCREENS, SIZES } from '../screens.mjs';
const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i < 0 ? d : process.argv[i + 1];
};
const recording = readRecording();
const dist = path.resolve(arg('dist'));
const seconds = Number(arg('seconds', 30));
const only = arg('only', 'laptop desk');
const quiet = process.argv.includes('--quiet');
const profile = arg('profile');
const size = only.split(' ')[0];
const screen = SCREENS[size].find((one) => `${size} ${one.name}` === only);
const unlit = () => {
  for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext])
    if (kind)
      for (const call of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) kind.prototype[call] = function () {};
};
const offsets = {
  marks: (m) => m.data.at,
  book: (m) => m.data.sequence / 1e6,
  trades: (m) => Date.parse(m.data.ts),
};
function feed(page) {
  const open = new Map();
  let line,
    sent = 0,
    seq = 0;
  const say = (m, round = 0) => {
    const said = structuredClone(m);
    if (said.ch === 'marks') said.data.at = Date.now();
    if (said.ch === 'trades' && said.data.type === 'trade') {
      said.data.ts = new Date().toISOString();
      said.data.tradeId = `${said.data.tradeId}${round}`;
      said.data.sequence = ++seq;
    }
    line?.send(JSON.stringify(said));
    sent++;
  };
  const stop = (key) => {
    for (const t of open.get(key)?.timers ?? []) clearTimeout(t);
    open.delete(key);
  };
  const start = (key) => {
    stop(key);
    const its = recording.live[key];
    const state = { timers: [] };
    open.set(key, state);
    for (const m of its?.first ?? []) say(m);
    if (quiet || !its?.next.length) return;
    const ch = key.split('|')[0];
    const all = its.next;
    const base = offsets[ch] ? offsets[ch](all[0]) : 0;
    const at = all.map((m, i) => (offsets[ch] ? offsets[ch](m) - base : i * 2000));
    const span = at.at(-1) + (ch === 'marks' ? 3000 : ch === 'book' ? 540 : 1200);
    let round = 0;
    const run = () => {
      if (open.get(key) !== state) return;
      state.timers = [];
      if (round && ch === 'book') for (const m of its.first) say(m);
      all.forEach((m, i) => state.timers.push(setTimeout(() => say(m, round), at[i])));
      state.timers.push(
        setTimeout(() => {
          round++;
          run();
        }, span),
      );
    };
    state.timers.push(setTimeout(run, 500));
  };
  return {
    sent: () => sent,
    end: () => [...open.keys()].forEach(stop),
    ready: page.routeWebSocket(/\/ws\/stream/, (ws) => {
      line = ws;
      ws.onMessage((raw) => {
        const asked = JSON.parse(String(raw));
        const keys = (asked.channels ?? []).map((c) => [c.ch, c.market ?? '', c.interval ?? ''].join('|'));
        if (asked.op === 'subscribe') {
          ws.send(
            JSON.stringify({
              op: 'ack',
              for: 'subscribe',
              id: asked.id,
              results: asked.channels.map((c, i) => ({ i, ...c, ...(c.market && { symbol: c.market }), ok: true })),
              receivedAt: Date.now(),
              sentAt: Date.now(),
            }),
          );
          keys.forEach(start);
        } else if (asked.op === 'resync') keys.forEach(start);
        else if (asked.op === 'unsubscribe') keys.forEach(stop);
      });
    }),
  };
}
const server = await replay({ dist, recording, now: Date.now, wait: 40 });
const browser = await openBrowser(chromium, { args: believes() });
try {
  const context = await browser.newContext({
    ...SIZES[size],
    baseURL: server.origin,
    locale: 'en-US',
    timezoneId: 'UTC',
    storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] },
  });
  const page = await context.newPage();
  const live = feed(page);
  await live.ready;
  await page.addInitScript(unlit);
  await page.goto(screen.path, { waitUntil: 'commit' });
  await page.waitForFunction(
    (w) => w.every((one) => new RegExp(one).test(document.body?.innerText ?? '')),
    screen.stands.map((o) => o.source),
    { timeout: 60000, polling: 250 },
  );
  await new Promise((d) => setTimeout(d, 15000));
  const root = await browser.newBrowserCDPSession();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const procs = async () => {
    const all = {};
    for (const p of (await root.send('SystemInfo.getProcessInfo')).processInfo) all[p.type] = (all[p.type] ?? 0) + p.cpuTime;
    return all;
  };
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  if (profile) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
    await cdp.send('Profiler.start');
  }
  const [p0, m0, s0, a0, t0] = [
    await procs(),
    await metrics(),
    live.sent(),
    server.told.filter((x) => x.kind === 'answer').length,
    performance.now(),
  ];
  await new Promise((d) => setTimeout(d, seconds * 1000));
  const [p1, m1, s1, a1, t1] = [
    await procs(),
    await metrics(),
    live.sent(),
    server.told.filter((x) => x.kind === 'answer').length,
    performance.now(),
  ];
  if (profile) {
    const got = await cdp.send('Profiler.stop');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, `open-${only.replace(' ', '-')}.cpuprofile`), JSON.stringify(got.profile));
  }
  const took = (t1 - t0) / 1000;
  const pct = (x) => Math.round((x / took) * 1000) / 10;
  const out = {
    only,
    quiet,
    renderer: pct((p1.renderer ?? 0) - (p0.renderer ?? 0)),
    gpu: pct((p1.GPU ?? 0) - (p0.GPU ?? 0)),
    browser: pct(p1.browser - p0.browser),
    main: pct(m1.TaskDuration - m0.TaskDuration),
    script: pct(m1.ScriptDuration - m0.ScriptDuration),
    style: pct(m1.RecalcStyleDuration - m0.RecalcStyleDuration),
    layout: pct(m1.LayoutDuration - m0.LayoutDuration),
    layouts: (m1.LayoutCount - m0.LayoutCount) / took,
    styles: (m1.RecalcStyleCount - m0.RecalcStyleCount) / took,
    messages: (s1 - s0) / took,
    answers: (a1 - a0) / took,
    missing: server.missing.size,
  };
  for (const k of ['layouts', 'styles', 'messages', 'answers']) out[k] = Math.round(out[k] * 10) / 10;
  console.log(JSON.stringify(out));
  live.end();
} finally {
  await browser.close();
  await server.close();
}
