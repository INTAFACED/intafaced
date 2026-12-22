import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
useDemoNode();
const canvas = (page) => page.getByTestId('perps-chart').locator('canvas').first();
for (let i = 0; i < 6; i++)
  test('open timing ' + i, async ({ page }) => {
    test.setTimeout(120000);
    await openDesk(page, 1440, 900, () => routeDeskSettings(page, 'trade.desk.layouts', null));
    await expect(canvas(page)).toBeVisible();
    await page.goto('about:blank');
    const reqs = [];
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    let t0;
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.includes('/api/')) reqs.push([Date.now(), u.pathname.replace('/api/v1', '') + u.search]); });
    await page.addInitScript(() => {
      window.__lt = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true });
    });
    await cdp.send('Profiler.start');
    t0 = Date.now();
    await page.goto('/trade/futures');
    await expect(canvas(page)).toBeVisible();
    const drawn = Date.now() - t0;
    const { profile } = await cdp.send('Profiler.stop');
    await page.waitForTimeout(1500);
    const lt = await page.evaluate(() => window.__lt);
    const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const dt = profile.timeDeltas; 
    const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const total = new Map();
    profile.samples.forEach((id, k) => { const ms = dt[k] / 1000; const n = byId.get(id); const f = n.callFrame; const key = f.functionName + ' ' + f.url.split('/').pop().slice(0, 40) + ':' + f.lineNumber + ':' + f.columnNumber; self.set(key, (self.get(key) ?? 0) + ms);
      const seen = new Set(); let at = id; while (at !== undefined) { const g = byId.get(at).callFrame; const kk = g.functionName + ' ' + g.url.split('/').pop().slice(0, 40) + ':' + g.lineNumber + ':' + g.columnNumber; if (!seen.has(kk)) { seen.add(kk); total.set(kk, (total.get(kk) ?? 0) + ms); } at = parent.get(at); } });
    const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, v]) => Math.round(v) + 'ms ' + n).join(' | ');
    const count = {}; for (const [at, u] of reqs) { const k = u.split('?')[0]; (count[k] ??= []).push(at - t0); }
    console.log('TIMING ' + i + ' drawn ' + drawn + ' longtasks ' + JSON.stringify(lt) + ' nodes ' + (await page.evaluate(() => document.querySelectorAll('*').length)));
    console.log('REQS ' + i + ' ' + JSON.stringify(count));
    if (i === 2) { console.log('SELF ' + top(self, 30)); console.log('TOTAL ' + top(total, 90)); }
  });
