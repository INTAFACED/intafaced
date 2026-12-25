// How long the page stands still while the moving background starts: with Direct3D, as on any Windows PC, and with Chrome's own software drawing.
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { open } from './serve.mjs';
const [dist, file, out] = process.argv.slice(2),
  PORT = 8124,
  AT = `http://localhost:${PORT}`;
mkdirSync(out, { recursive: true });
const app = await open(dist, file, PORT),
  said = [];
const WAYS = {
  direct3d: ['--use-angle=d3d11-warp', '--ignore-gpu-blocklist'],
  direct3dplain: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
  software: [],
};
for (const [way, args] of Object.entries(WAYS))
  for (const from of ['borrow', 'home']) {
    // A profile of its own: nothing is kept from a visit before, as for somebody who comes for the first time. The second round comes back.
    const dir = mkdtempSync(join(tmpdir(), 'look-'));
    for (const round of ['first', 'again']) {
      const ctx = await chromium.launchPersistentContext(dir, {
        channel: 'chrome',
        headless: true,
        args,
        viewport: { width: 1536, height: 730 },
        screen: { width: 1536, height: 864 },
        deviceScaleFactor: 1.25,
        locale: 'en-US',
      });
      const page = ctx.pages()[0] ?? (await ctx.newPage()),
        room = app.use(from);
      try {
        await page.addInitScript(() => {
          const g = (globalThis.__gl = { ms: 0, by: {}, first: 0, last: 0, long: [], frames: [] });
          for (const P of [WebGL2RenderingContext.prototype])
            for (const k of [
              'compileShader',
              'linkProgram',
              'getShaderParameter',
              'getProgramParameter',
              'getUniformLocation',
              'getAttribLocation',
              'useProgram',
              'drawArrays',
              'drawArraysInstanced',
              'getQueryParameter',
              'getExtension',
              'getParameter',
            ]) {
              const was = P[k];
              P[k] = function (...a) {
                const t = performance.now(),
                  r = was.apply(this, a),
                  ms = performance.now() - t;
                g.ms += ms;
                g.by[k] = (g.by[k] ?? 0) + ms;
                g.first ||= t;
                g.last = t;
                return r;
              };
            }
          const get = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (...a) {
            const t = performance.now(),
              r = get.apply(this, a),
              ms = performance.now() - t;
            if (a[0] === 'webgl2') g.by.getContext = (g.by.getContext ?? 0) + ms;
            return r;
          };
          try {
            new PerformanceObserver((l) =>
              l.getEntries().forEach((e) => g.long.push([Math.round(e.startTime), Math.round(e.duration)])),
            ).observe({ type: 'longtask', buffered: true });
          } catch {}
          let was = 0;
          const go = (t) => {
            if (was && t - was > 50) g.frames.push([Math.round(was), Math.round(t - was)]);
            was = g.lastFrame = t;
            requestAnimationFrame(go);
          };
          requestAnimationFrame(go);
        });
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
        }, room.keep ?? {});
        await page.goto(AT + room.url, { timeout: 30000 });
        // Compare the same six-second frame sample even on a slow renderer.
        await page.waitForFunction(() => globalThis.__gl.lastFrame >= 6000);
        const it = await page.evaluate(() => {
          const g = globalThis.__gl,
            c = document.createElement('canvas').getContext('webgl2'),
            x = c?.getExtension('WEBGL_debug_renderer_info');
          return {
            gpu: x ? c.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'none',
            par: !!c?.getExtension('KHR_parallel_shader_compile'),
            ms: Math.round(g.ms),
            first: Math.round(g.first),
            by: Object.fromEntries(
              Object.entries(g.by)
                .map(([k, v]) => [k, Math.round(v)])
                .filter(([, v]) => v > 1),
            ),
            long: g.long,
            gaps: g.frames,
          };
        });
        said.push({ way, from, round, ...it });
        console.log(JSON.stringify(said.at(-1)));
        await page.screenshot({ path: `${out}/speed-${way}-${from}-${round}.png` });
      } catch (e) {
        console.log(way, from, round, String(e).slice(0, 200));
      }
      await ctx.close();
    }
  }
writeFileSync(`${out}/said.json`, JSON.stringify(said, null, 1));
app.close();
process.exit(0);
