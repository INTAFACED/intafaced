// What a person meets when Activity opens cold with 10,000 made-up fills. node use.mjs <distA,distB> <rounds> <sizes> <kind> [browser]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { heavy } from './fixture.mjs';
const ROOT = path.resolve(import.meta.dirname, '../../apps/customer') + '/';
const pw = createRequire(ROOT + 'package.json')('@playwright/test');
const { believes, readRecording, replay } = await import(ROOT + 'speed/replay.mjs');
const { SIZES } = await import(ROOT + 'speed/screens.mjs');
const [dists, rounds, sizes, kind = 'varied', browser = 'chromium'] = process.argv.slice(2);
const D = dists.split(',').map((d) => path.resolve(d));
const chromium = browser === 'chromium';
// none: the account of the recording as it is, with a handful of trades
const recording = kind === 'none' ? readRecording() : heavy(readRecording(), kind);
const gpu = process.env.X10_GPU ? ['--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] : [];
const without = process.env.X10_GPU ? { channel: 'chromium', ignoreDefaultArgs: ['--enable-unsafe-swiftshader', '--disable-gpu'] } : {};
const servers = await Promise.all(D.map((dist) => replay({ dist, recording, now: Date.now, wait: 10 })));
const probe = () => {
  const p = (window.__p = { long: [], gaps: [], keys: [], says: [], fills: [] });
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => p.long.push([e.startTime, e.duration]))).observe({
      type: 'longtask',
      buffered: true,
    });
  } catch {}
  new PerformanceObserver((l) => l.getEntries().forEach((e) => /venue\/fills/.test(e.name) && p.fills.push(e.responseEnd))).observe({
    type: 'resource',
    buffered: true,
  });
  // the same ruler in every browser: how long a turn of the page took to come
  const c = new MessageChannel();
  let was = performance.now();
  c.port1.onmessage = () => {
    const now = performance.now();
    if (now - was > 30) p.gaps.push([was, now - was]);
    was = now;
    setTimeout(() => c.port2.postMessage(0), 0);
  };
  c.port2.postMessage(0);
  addEventListener(
    'keydown',
    (e) => {
      const heard = performance.now();
      requestAnimationFrame(() => setTimeout(() => p.keys.push([e.timeStamp, heard - e.timeStamp, performance.now() - e.timeStamp])));
    },
    true,
  );
  let last = '';
  const look = () => {
    const t = document.querySelector('#root')?.textContent ?? '';
    if (t !== last) {
      const lines = document.querySelectorAll('.a-line').length;
      const list = document.querySelector('.a-lines')?.textContent ?? /Funding((?:Today|Yesterday|\w+day \d+ \w+).*)/s.exec(t)?.[1] ?? '';
      const was = p.says.at(-1)?.[1];
      if (list !== was) p.says.push([performance.now(), list, lines]);
      last = t;
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
const WEEK = 8 * 864e5;
{
  const b = await pw[browser].launch(chromium ? { ...without, args: gpu } : {});
  const p = await b.newPage();
  const draws = await p.evaluate(() => {
    const g = document.createElement('canvas').getContext('webgl');
    const x = g?.getExtension('WEBGL_debug_renderer_info');
    return g ? g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER) : 'none';
  });
  console.log('draws with', draws, b.version());
  await b.close();
}
const all = {};
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const finals = {};
for (let r = 0; r < +rounds; r++)
  for (const size of sizes.split(','))
    for (let k = 0; k < D.length; k++) {
      const i = (k + r) % D.length;
      const slow = +(/x(\d)/.exec(size)?.[1] ?? 1);
      const b = await pw[browser].launch(
        chromium ? { ...without, args: [...gpu, ...believes(), '--enable-features=PartitionAllocAdjustSizeWhenInForeground'] } : {},
      );
      const { isMobile, ...where } = SIZES[size.replace(/x\d/, '')];
      const ctx = await b.newContext({
        ...where,
        ...(isMobile && browser !== 'firefox' ? { isMobile } : {}),
        baseURL: servers[i].origin,
        locale: 'en-US',
        timezoneId: 'UTC',
        ignoreHTTPSErrors: true,
        storageState: {
          cookies: [],
          origins: [{ origin: servers[i].origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }],
        },
      });
      const p = await ctx.newPage();
      if (kind !== 'week' && kind !== 'none') {
        // the read of the last week gets the last week, as the exchange gives it
        await p.route(/venue\/fills\?/, async (route) => {
          const since = Date.parse(new URL(route.request().url()).searchParams.get('since') ?? '');
          if (!(since > Date.now() - WEEK)) return route.continue();
          const got = await route.fetch();
          const body = await got.json();
          const from = recording.at - 7 * 864e5;
          return route.fulfill({ response: got, json: { ...body, value: body.value.filter((one) => Date.parse(one.filledAt) >= from) } });
        });
      }
      if (slow > 1) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: slow });
      const prof = process.env.X10_PROF && chromium ? await ctx.newCDPSession(p) : null;
      if (prof) {
        await prof.send('Profiler.enable');
        await prof.send('Profiler.setSamplingInterval', { interval: 200 });
        await prof.send('Profiler.start');
      }
      const wrong = [];
      p.on('pageerror', (e) => wrong.push(String(e).slice(0, 200)));
      await p.addInitScript(probe);
      await p.goto('/money/activity', { waitUntil: 'commit' });
      const started = Date.now();
      let [seen, since] = [0, Date.now()];
      // until the list hasn't changed for two seconds
      while (Date.now() - started < 25_000) {
        void p.keyboard.press('Shift').catch(() => 0);
        await new Promise((done) => setTimeout(done, 40));
        if ((Date.now() - started) % 5 === 0 || Date.now() - since > 2_000) {
          const now = await p.evaluate(() => [window.__p.says.length, window.__p.says.at(-1)?.[1].length ?? 0, window.__p.fills.length]);
          if (now[0] !== seen) [seen, since] = [now[0], Date.now()];
          else if (now[1] > 150 && now[2] > 1 && Date.now() - since > 2_000) break;
        }
      }
      const d = await p.evaluate(() => ({ ...window.__p, whole: document.querySelector('#root')?.innerText ?? '' }));
      if (prof)
        fs.writeFileSync(
          `${process.env.X10_PROF}/prof-${size}-${path.basename(D[i])}-${r}.json`,
          JSON.stringify((await prof.send('Profiler.stop')).profile),
        );
      if (r === 0 && process.env.X10_SHOT)
        await p.screenshot({ path: `${process.env.X10_SHOT}-${browser}-${size}-${path.basename(D[i])}.png` });
      await b.close();
      const from = Math.min(...d.fills);
      const after = d.keys.filter(([t]) => t > from - 50);
      const worst = (at) => Math.round(Math.max(0, ...after.map((x) => x[at])));
      const p95 = after.map((x) => x[1]).sort((a, b) => a - b)[Math.floor(after.length * 0.95)] ?? -1;
      const final = d.says.at(-1);
      // all the lines with their figures; a coin's logo takes the place of its letter later
      const stood = d.says.find(([, list]) => list.length > 150 && list.length >= final[1].length * 0.97);
      const one = {
        longest: Math.round(Math.max(0, ...d.long.map((x) => x[1]))),
        longestAfter: Math.round(Math.max(0, ...d.long.filter(([t, x]) => t + x > from).map((x) => x[1]))),
        gapAfter: Math.round(Math.max(0, ...d.gaps.filter(([t, x]) => t + x > from).map((x) => x[1]))),
        gap: Math.round(Math.max(0, ...d.gaps.map((x) => x[1]))),
        blocked: Math.round(d.gaps.reduce((a, [, x]) => a + x - 30, 0)),
        keyWorst: worst(1),
        keyP95: Math.round(p95),
        keyDrawn: worst(2),
        figures: Math.round((stood?.[0] ?? 0) - from),
        usable: Math.round((final?.[0] ?? 0) - from),
        opened: Math.round(final?.[0] ?? 0),
        states: d.says.length,
        wrong: wrong.length,
      };
      const n = `${browser} ${size} ${path.basename(D[i])}`;
      (all[n] ??= []).push(one);
      ((finals[size] ??= {})[d.whole.replace(/\s+/g, ' ')] ??= []).push(path.basename(D[i]));
      console.log(
        n.padEnd(28),
        JSON.stringify(one),
        JSON.stringify(d.says.map(([t, s, l]) => [Math.round(t - from), l, s.length])),
        wrong.join(' | '),
      );
    }
console.log('--- medians');
for (const [n, a] of Object.entries(all).sort())
  console.log(
    n.padEnd(28),
    Object.keys(a[0])
      .map((k) => `${k} ${med(a.map((x) => x[k]))}`)
      .join('  '),
    ' runs',
    a.length,
  );
for (const [size, set] of Object.entries(finals)) {
  const [first, ...rest] = Object.entries(set);
  console.log(
    `${size}: ${rest.length + 1} different final pages`,
    Object.values(set)
      .map((of) => of.join(','))
      .join(' | '),
  );
  for (const [text] of rest) {
    const [a, b] = [first[0].split(' '), text.split(' ')];
    let k = 0;
    while (a[k] === b[k]) k += 1;
    let end = 1;
    while (a.at(-end) === b.at(-end)) end += 1;
    console.log(
      '  differ:',
      a
        .slice(k - 3, a.length - end + 2)
        .join(' ')
        .slice(0, 200),
      '=>',
      b
        .slice(k - 3, b.length - end + 2)
        .join(' ')
        .slice(0, 200),
    );
  }
}
await Promise.all(servers.map((s) => s.close()));
process.exit(0);
