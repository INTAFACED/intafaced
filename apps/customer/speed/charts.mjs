/**
 * How busy the desk's charts keep the browser: so many of them side by side, with their indicators, while prices come in and while one is pulled along.
 * The charts stand alone, without the desk around them, on candles worked out here. It times with the thread's own clock, which a busy machine stops too.
 *
 *   node apps/customer/speed/charts.mjs --build before.js            on main, and "after.js" on your change
 *   node apps/customer/speed/charts.mjs before.js after.js           both in turns, and whether both draw the same
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const { values: say, positionals: files } = parseArgs({
  allowPositionals: true,
  options: {
    build: { type: 'string' },
    charts: { type: 'string', default: '16' },
    candles: { type: 'string', default: '5000' },
    studies: { type: 'string', default: 'ema,bb,rsi' },
    runs: { type: 'string', default: '3' },
    seconds: { type: 'string', default: '4' },
    profile: { type: 'string' },
    pictures: { type: 'string' },
  },
});
const { chromium } = await import('@playwright/test');
const { openBrowser } = await import('./replay.mjs');
const APP = fileURLToPath(new URL('..', import.meta.url));

/** What runs in the page. It reaches the chart as the desk does, with an exchange that holds nothing but prices. */
const PAGE = `
import { Stage } from '${APP}src/next/ui/desk/chart/stage.ts';
import { studyOf } from '${APP}src/next/ui/desk/chart/own-studies.ts';
const live = (value) => {
  let is = { is: 'known', value, at: Date.now() };
  const ears = new Set();
  return { read: () => is, watch: (f) => (ears.add(f), () => void ears.delete(f)), set: (v) => { is = { is: 'known', value: v, at: Date.now() }; for (const f of ears) f(); } };
};
const chance = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const none = live([]);
window.open = undefined;
window.charts = ({ charts, candles, studies }) => {
  const across = Math.ceil(Math.sqrt(charts)), all = [];
  document.body.style.cssText = 'margin:0;background:#0a0b0c;display:grid;height:980px;width:1710px;gap:2px;grid-template-columns:repeat(' + across + ',1fr)';
  const began = Math.floor(Date.now() / 900000) * 900000 - (candles - 1) * 900000;
  for (let k = 0; k < charts; k++) {
    const luck = chance(k + 7), list = [];
    let p = 40000 + k * 500;
    for (let i = 0; i < candles; i++) {
      const o = p, c = o + (luck() - 0.5) * 120;
      list.push({ t: began + i * 900000, o, h: Math.max(o, c) + luck() * 40, l: Math.min(o, c) - luck() * 40, c, v: Math.round(luck() * 1000) / 10 });
      p = c;
    }
    const feed = Object.assign(live(list), { older: async () => false }), quote = live({ mark: p.toFixed(0), last: p.toFixed(0), change24h: '0' });
    const host = document.createElement('div');
    host.style.cssText = 'position:relative;min-width:0;min-height:0;overflow:hidden';
    const sheets = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; host.append(c); return c; });
    document.body.append(host);
    const book = live({ bids: [], asks: [], spread: '0', mid: p.toFixed(0) });
    const plug = { candles: () => feed, quote: () => quote, book: () => book, positions: none, orders: none, fills: none, alerts: none, preview: () => ({ problems: [] }) };
    const stage = new Stage(host, sheets, plug, { id: 'M' + k, base: 'M' + k, quote: 'USDC', priceStep: () => '1', sizeStep: '0.001' },
      { iv: '15m', style: 'candles', scale: 'linear', volume: true, mine: true, vs: [], studies: studies.map((id, n) => ({ key: id + n, id, p: studyOf(id).inputs.map((i) => i.first) })) },
      { hands: { held: live(null), review() {}, press() {} }, say() {}, menu() {}, drawn() {}, tool() {}, write() {}, still: true });
    all.push({ stage, feed, quote, luck, sheets, list });
  }
  window.all = all;
};
window.tick = () => {
  for (const one of window.all) {
    const last = one.list.at(-1), c = last.c + (one.luck() - 0.5) * 30;
    one.list = [...one.list.slice(0, -1), { ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c), v: last.v + 1 }];
    one.feed.set(one.list);
    one.quote.set({ mark: c.toFixed(0), last: c.toFixed(0), change24h: '0' });
  }
};
`;

async function bundle() {
  const at = mkdtempSync(join(tmpdir(), 'charts-'));
  try {
    writeFileSync(join(at, 'page.js'), PAGE);
    const made = await build({
      configFile: false,
      root: APP,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' },
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: join(at, 'page.js'), output: { format: 'es', codeSplitting: false } },
        modulePreload: false,
      },
    });
    return [made].flat()[0].output.filter((o) => o.type === 'chunk')[0].code;
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

const middle = (all) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];
async function measure(browser, code) {
  const page = await browser.newPage({ viewport: { width: 1710, height: 980 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => console.error(String(e)));
  await page.route('http://charts.local/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('http://charts.local/');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  await page.addScriptTag({ type: 'module', content: code });
  await page.waitForFunction(() => window.charts);
  await page.evaluate((how) => window.charts(how), {
    charts: Number(say.charts),
    candles: Number(say.candles),
    studies: say.studies.split(',').filter(Boolean),
  });
  await sleep(1200);
  const busy = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return metrics.find((m) => m.name === 'TaskDuration').value;
  };
  /** The share of a second the page's thread worked, while prices come in ten times a second. */
  const during = async (also) => {
    await page.evaluate(() => void (window.beat = setInterval(window.tick, 100)));
    await sleep(300);
    const [from, began] = [await busy(), performance.now()];
    if (also) await also(began);
    else await sleep(Number(say.seconds) * 1000);
    const share = ((await busy()) - from) / ((performance.now() - began) / 1000);
    await page.evaluate(() => clearInterval(window.beat));
    return share;
  };
  if (say.profile) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.start');
  }
  const prices = await during();
  if (say.profile) {
    const { profile } = await cdp.send('Profiler.stop');
    writeFileSync(say.profile, JSON.stringify(profile));
  }
  const pulled = await during(async (began) => {
    await page.mouse.move(200, 120);
    await page.mouse.down();
    for (let i = 0; performance.now() - began < Number(say.seconds) * 1000; i++) await page.mouse.move(200 + 90 * Math.sin(i / 20), 120);
    await page.mouse.up();
  });
  await page.close();
  return { prices, pulled };
}
/** Four charts after the same prices, their sheets laid on each other: two builds have to show the same. */
async function pictures(browser, code) {
  const page = await browser.newPage({ viewport: { width: 1710, height: 980 }, deviceScaleFactor: 2 });
  await page.route('http://charts.local/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.clock.install({ time: new Date('2027-01-02T06:07:00Z') });
  await page.goto('http://charts.local/');
  await page.clock.pauseAt(new Date('2027-01-02T06:08:00Z'));
  await page.addScriptTag({ type: 'module', content: code });
  await page.waitForFunction(() => window.charts);
  await page.evaluate((how) => window.charts(how), { charts: 4, candles: 1500, studies: say.studies.split(',').filter(Boolean) });
  await page.clock.runFor(2000);
  for (let i = 0; i < 25; i++) {
    await page.evaluate(() => window.tick());
    await page.clock.runFor(130);
  }
  await page.clock.runFor(3000);
  const all = await page.evaluate(() =>
    window.all.map(({ sheets }) => {
      const on = document.createElement('canvas').getContext('2d');
      [on.canvas.width, on.canvas.height] = [sheets[0].width, sheets[0].height];
      on.fillRect(0, 0, on.canvas.width, on.canvas.height);
      for (const sheet of sheets) on.drawImage(sheet, 0, 0);
      return on.canvas.toDataURL();
    }),
  );
  await page.close();
  return all;
}
/** How many points differ at all, and by how much of 255 the worst one does. */
async function apart(browser, a, b) {
  const page = await browser.newPage();
  const said = await page.evaluate(
    async ([a, b]) => {
      const points = async (address) => {
        const it = await createImageBitmap(await (await fetch(address)).blob()),
          on = new OffscreenCanvas(it.width, it.height).getContext('2d');
        on.drawImage(it, 0, 0);
        return on.getImageData(0, 0, it.width, it.height).data;
      };
      let [all, other, worst] = [0, 0, 0];
      for (const k of a.keys()) {
        const [x, y] = [await points(a[k]), await points(b[k])];
        all += x.length / 4;
        for (let i = 0; i < x.length; i += 4) {
          const far = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
          if (far) other++;
          worst = Math.max(worst, far);
        }
      }
      return { all, other, worst };
    },
    [a, b],
  );
  await page.close();
  return said;
}

if (say.build) writeFileSync(say.build, await bundle());
else {
  const browser = await openBrowser(chromium, { args: ['--enable-gpu-rasterization'] });
  const builds = files.length ? files.map((file) => [basename(file), readFileSync(file, 'utf8')]) : [['now', await bundle()]];
  const seen = builds.map(() => []);
  for (let i = 0; i < Number(say.runs); i++) for (const [k, [, code]] of builds.entries()) seen[k].push(await measure(browser, code));
  const share = (v) => `${(v * 100).toFixed(1)}%`;
  console.log(
    `${say.charts} charts, ${say.candles} candles each, ${say.studies || 'no indicators'}, 10 prices a second: how busy the page's thread is`,
  );
  for (const [k, [name]] of builds.entries())
    console.log(
      name.padEnd(12),
      `prices ${share(middle(seen[k].map((r) => r.prices)))} (${seen[k].map((r) => share(r.prices)).join(' ')})`,
      `  pulled ${share(middle(seen[k].map((r) => r.pulled)))}`,
    );
  if (builds.length > 1) {
    const [a, b] = [await pictures(browser, builds[0][1]), await pictures(browser, builds[1][1])],
      { all, other, worst } = await apart(browser, a, b);
    console.log(other ? `${other} of ${all} points differ, the worst by ${worst} of 255.` : 'Both show the same, point for point.');
    if (say.pictures)
      for (const [name, them] of [
        ['a', a],
        ['b', b],
      ])
        writeFileSync(`${say.pictures}-${name}.png`, Buffer.from(them[0].split(',')[1], 'base64'));
  }
  await browser.close();
}
