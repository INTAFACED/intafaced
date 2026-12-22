import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { FRAMES_A_SECOND, chartsDesk, clockInFrames, countDeskWork, fastMarket, layoutsWith } from '../testing/desk-load.test-util.mjs';

useDemoNode();
test.describe.configure({ mode: 'parallel' });

const LANE = path.resolve(process.cwd(), '../..');
const OUT = path.join(process.env.PERPS_FIT_SHOTS ?? path.join(LANE, 'shots'), 'load');
const ASKED = path.join(LANE, 'measure.json');
const PLAN = {
  builds: {},
  repeats: 1,
  counts: [1, 4, 8, 16],
  size: [2560, 1440],
  parts: ['stream', 'keys', 'markets', 'layouts', 'hidden'],
  switches: 10,
  profile: false,
  ...(fs.existsSync(ASKED) ? JSON.parse(fs.readFileSync(ASKED, 'utf8')) : {}),
};
test.skip(Object.keys(PLAN.builds).length === 0, 'a measurement, run by hand with measure.json naming the builds to compare');

const MIME = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};
const servers = {};
test.beforeAll(async () => {
  for (const [name, dir] of Object.entries(PLAN.builds)) {
    const server = http.createServer((req, res) => {
      const want = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let file = path.join(dir, want);
      if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    servers[name] = { server, url: `http://127.0.0.1:${server.address().port}` };
  }
});
test.afterAll(async () => {
  for (const { server } of Object.values(servers)) await new Promise((ok) => server.close(ok));
});

const drawn = (page, count, since) =>
  page.evaluate(
    ([count, since]) => window.__work.charts.filter((c) => c.dataAt >= since && c.element.isConnected && !c.removed).length >= count,
    [count, since],
  );
const chartFeeds = (page) => page.evaluate(() => window.__work.counts.chartSetData);

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const counts = (page) => page.evaluate(() => ({ ...window.__work.counts }));
const since = (a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, +(b[k] - (a[k] ?? 0)).toFixed(1)]));
async function cpu(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const all = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  return {
    task: all.TaskDuration * 1000,
    script: all.ScriptDuration * 1000,
    layout: all.LayoutDuration * 1000,
    style: all.RecalcStyleDuration * 1000,
  };
}
async function memory(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await cdp.send('Memory.getDOMCounters');
  return { heapMB: +(heap.usedSize / 1048576).toFixed(1), nodes: dom.nodes, listeners: dom.jsEventListeners };
}
const sentOf = (page) => page.evaluate(() => ({ ...window.__feed.sent }));
const channelsOf = (page) => page.evaluate(() => ({ sockets: window.__feed.sockets(), channels: window.__feed.channels() }));

async function marketSecond({ page, cdp, clock }, frame = clock.frame) {
  const [n0, s0] = [await counts(page), await sentOf(page)];
  const first = await cpu(cdp);
  let last = first;
  const each = [];
  for (let i = 0; i < FRAMES_A_SECOND; i += 1) {
    await frame();
    const now = await cpu(cdp);
    each.push(now.task - last.task);
    last = now;
  }
  const sorted = [...each].sort((a, b) => a - b);
  return {
    cpuMs: since(first, last),
    framesOver16ms: each.filter((ms) => ms > 1000 / 60).length,
    framesOver50ms: each.filter((ms) => ms > 50).length,
    medianFrameMs: +median(each).toFixed(1),
    p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
    worstFrameMs: +sorted.at(-1).toFixed(1),
    counts: since(n0, await counts(page)),
    messages: since(s0, await sentOf(page)),
  };
}

function hottest({ nodes, samples, timeDeltas }, top = 40) {
  const self = new Map();
  samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + timeDeltas[i]));
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  const own = new Map();
  const under = new Map();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const label = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
  const walk = (node, above) => {
    const name = label(node);
    let time = self.get(node.id) ?? 0;
    own.set(name, (own.get(name) ?? 0) + time);
    const inside = above.has(name) ? above : new Set(above).add(name);
    for (const child of node.children ?? []) time += walk(byId.get(child), inside);
    if (!above.has(name)) under.set(name, (under.get(name) ?? 0) + time);
    return time;
  };
  walk(nodes[0], new Set());
  const list = (m) =>
    [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, top)
      .map(([name, us]) => `${((us / total) * 100).toFixed(1)}% ${name}`);
  return { self: list(own), total: list(under) };
}

async function openLoadedDesk(page, build, count) {
  const clock = await clockInFrames(page);
  await countDeskWork(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  const calls = { requests: 0 };
  page.on('request', (r) => (calls.requests += r.url().includes('/api/') ? 1 : 0));
  await openDesk(
    page,
    ...PLAN.size,
    async () => {
      await routeDeskSettings(page, 'trade.desk.layouts', layoutsWith(chartsDesk(count)));
      await fastMarket(page);
    },
    `${servers[build].url}/trade/futures`,
  );
  await expect.poll(() => drawn(page, count, 0), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(1500);
  return { page, cdp, calls, clock, count };
}

const frames = async (clock, times) => {
  for (let i = 0; i < times; i += 1) await clock.frame();
};
async function streaming({ page, clock }) {
  await clock.pause();
  await page.evaluate(() => window.__feed.start());
  await frames(clock, 20);
}

const PARTS = {
  async stream(desk, save) {
    const { page, cdp, calls, clock } = desk;
    save('connections', await channelsOf(page));
    await streaming(desk);
    const before = calls.requests;
    save('stream', await marketSecond(desk));
    save('requests', calls.requests - before);
    await page.evaluate(() => window.__work.startNaming());
    await frames(clock, FRAMES_A_SECOND);
    const named = await page.evaluate(() => window.__work.stopNaming());
    const total = Object.values(named).reduce((a, b) => a + b, 0);
    save('renders', {
      total,
      named: Object.fromEntries(
        Object.entries(named)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 45),
      ),
    });
    if (!PLAN.profile) return;
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.start');
    await frames(clock, FRAMES_A_SECOND / 2);
    save('profile', hottest((await cdp.send('Profiler.stop')).profile));
  },
  async keys(desk, save) {
    const { page, cdp, clock } = desk;
    const size = page
      .locator('[data-testid="perps-ticket"]')
      .filter({ visible: true })
      .first()
      .getByRole('textbox', { name: /^Size/ })
      .first();
    await size.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await streaming(desk);
    const took = [];
    for (const key of ['0', '.', '0', '1', '2', '3', 'Backspace', 'Backspace', 'Backspace', '4', '5', '6', 'Backspace', '7', '8', '9']) {
      await clock.frame();
      const before = await cpu(cdp);
      await page.keyboard.press(key);
      await clock.frame();
      took.push((await cpu(cdp)).task - before.task);
      await frames(clock, 3);
    }
    took.sort((a, b) => a - b);
    save('keys', { medianMs: median(took), lowMs: took[0], worstMs: took.at(-1), typed: await size.inputValue() });
  },
  async markets(desk, save) {
    const { page, cdp, clock, count } = desk;
    const field = page.getByTestId('perps-chart').locator('input.chart-symbol');
    const list = page.getByTestId('perps-chart-search');
    const took = [];
    for (const base of ['ETH', 'BTC', 'ETH', 'BTC']) {
      await field.click();
      await expect(list).toBeVisible();
      await page.keyboard.type(base);
      await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
      const [at, before, feeds, n0] = [
        await page.evaluate(() => performance.now()),
        await cpu(cdp),
        await chartFeeds(page),
        await counts(page),
      ];
      await page.keyboard.press('Enter');
      await expect.poll(() => drawn(page, Math.ceil(count / 2), at), { timeout: 40_000, intervals: [20] }).toBe(true);
      took.push({
        cpuMs: (await cpu(cdp)).task - before.task,
        chartFeeds: (await chartFeeds(page)) - feeds,
        commits: (await counts(page)).commits - n0.commits,
      });
      await expect(field).toHaveValue(`${base}-PERP`);
    }
    save('markets', { medianCpuMs: median(took.map((one) => one.cpuMs)), each: took });
  },
  async layouts({ page, cdp, count }, save) {
    await page.evaluate(() => window.__feed.start());
    const layouts = page.getByTestId('perps-layouts');
    const flip = async (times) => {
      for (let i = 0; i < times; i += 1) {
        const name = i % 2 === 0 ? 'Plain' : 'Load';
        const at = await page.evaluate(() => performance.now());
        await layouts.getByRole('button', { name, exact: true }).click();
        await expect(layouts.locator('[aria-current="true"]')).toHaveText(name);
        if (name === 'Load') await expect.poll(() => drawn(page, count, at), { timeout: 40_000 }).toBe(true);
        else await page.waitForTimeout(200);
      }
      await page.waitForTimeout(1200);
    };
    await flip(2);
    const before = await memory(cdp);
    await flip(PLAN.switches);
    const after = await memory(cdp);
    const chartsLeft = await page.evaluate(() => window.__work.charts.filter((c) => !c.removed).length);
    save('layouts', { before, after, switches: PLAN.switches, chartsLeft, ...(await channelsOf(page)) });
  },
  async hidden(desk, save) {
    const { page, calls, clock } = desk;
    await streaming(desk);
    await page.evaluate(() => window.__work.hide());
    await frames(clock, 10);
    const before = calls.requests;
    save('hidden', await marketSecond(desk));
    save('requests', calls.requests - before);
  },
};

for (let rep = 1; rep <= PLAN.repeats; rep += 1)
  for (const count of PLAN.counts)
    for (const part of PLAN.parts)
      for (const build of Object.keys(PLAN.builds))
        test(`desk load: ${part}, ${count} charts, ${build}, run ${rep}`, async ({ page }) => {
          test.setTimeout(290_000);
          const result = { build, count, part, rep };
          const save = (name, value) => {
            result[name] = value;
            fs.mkdirSync(OUT, { recursive: true });
            fs.writeFileSync(path.join(OUT, `${part}-${count}-${build}-${rep}.json`), JSON.stringify(result, null, 1));
          };
          const desk = await openLoadedDesk(page, build, count);
          await PARTS[part](desk, save);
        });
