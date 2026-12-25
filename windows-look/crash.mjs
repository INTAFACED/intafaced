// node crash.mjs <dist> <recordings> <out> [channel]: the graphics part of Chrome ends once while a room is open. What is there 5 seconds later?
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { open } from './serve.mjs';
const [dist, file, out, channel = ''] = process.argv.slice(2),
  PORT = Number(process.env.PORT ?? 8123),
  all = [];
mkdirSync(out, { recursive: true });
const app = await open(dist, file, PORT);
for (const name of (process.env.ROOMS ?? 'home,desk,markets,coin').split(',')) {
  const b = await chromium.launch({
    ...(channel ? { channel } : {}),
    args:
      process.platform === 'win32'
        ? ['--use-angle=d3d11', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization']
        : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
  });
  const ctx = await b.newContext({ viewport: { width: 1920, height: 953 }, locale: 'en-US' }),
    page = await ctx.newPage(),
    room = app.use(name),
    row = { name, notes: [] };
  page.on('pageerror', (e) => row.notes.push(String(e).slice(0, 160)));
  await page.addInitScript((off) => {
    const Real = Date,
      now = () => Real.now() + off;
    globalThis.Date = new Proxy(Real, {
      construct: (T, a, N) => Reflect.construct(T, a.length ? a : [now()], N === globalThis.Date ? T : N),
      apply: () => new Real(now()).toString(),
      get: (T, k) => (k === 'now' ? now : Reflect.get(T, k)),
    });
  }, room.at - Date.now());
  await page.addInitScript((keep) => {
    for (const [k, v] of Object.entries(keep))
      try {
        localStorage.setItem(k, v);
      } catch {}
    const GL = (globalThis.GL = []);
    addEventListener('webglcontextlost', () => GL.push(['lost', Math.round(performance.now())]), true);
    addEventListener('contextrestored', (e) => GL.push(['ink', Math.round(performance.now()), e.target.className]), true);
    addEventListener('contextlost', (e) => GL.push(['inklost', Math.round(performance.now()), e.target.className]), true);
    addEventListener('webglcontextrestored', () => GL.push(['back', Math.round(performance.now())]), true);
  }, room.keep ?? {});
  try {
    await page.goto(`http://localhost:${PORT}${room.url}`, { timeout: 30000 });
    // Capture the rendered frame at each sampling point. The two recovery shots share the same clock.
    const frameAt = (ms) => page.waitForFunction((at) => performance.now() >= at, ms, { polling: 'raf' });
    await frameAt(Number(process.env.WAIT ?? 7000));
    await page.screenshot({ path: `${out}/crash-${name}-0before.png` });
    const s = await b.newBrowserCDPSession();
    const start = await page.evaluate(() => performance.now());
    await s.send('Browser.crashGpuProcess').catch((e) => row.notes.push(String(e).slice(0, 80)));
    await frameAt(start + 600);
    await page.screenshot({ path: `${out}/crash-${name}-1soon.png` }).catch((e) => row.notes.push(String(e).slice(0, 80)));
    await frameAt(start + 600 + Number(process.env.AFTER ?? 5000));
    await page.screenshot({ path: `${out}/crash-${name}-2after.png` });
    row.gl = await page.evaluate(() => ({
      events: globalThis.GL,
      bare: document.querySelector('canvas.pool')?.className,
      lost: document.querySelector('canvas.pool')?.getContext('webgl2')?.isContextLost(),
    }));
  } catch (e) {
    row.stopped = String(e).slice(0, 200);
  }
  all.push(row);
  console.log(JSON.stringify(row));
  await b.close();
}
writeFileSync(`${out}/said.json`, JSON.stringify(all, null, 1));
app.close();
process.exit(0);
