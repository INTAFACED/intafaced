// What the moving background does in a very wide window: when it is asked for, when it is there, how often it is drawn.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { open } from './serve.mjs';
const [dist, file, out] = process.argv.slice(2),
  PORT = 8123;
mkdirSync(out, { recursive: true });
const app = await open(dist, file, PORT),
  all = [];
const TRY = [
  ['home', '80', 2400, 1191, 0.8],
  ['home', '100', 1920, 953, 1],
  ['home', '80again', 2400, 1191, 0.8],
  ['home', 'wide1', 2400, 1191, 1],
  ['money', '80', 2400, 1191, 0.8],
  ['home', '90', 2133, 1059, 0.9],
  ['home', '67', 2880, 1429, 0.67],
];
for (const how of ['plain', 'direct3d']) {
  const b = await chromium.launch({
    channel: 'chrome',
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: how === 'plain' ? [] : ['--use-angle=d3d11', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  for (const [name, size, width, height, deviceScaleFactor] of TRY) {
    const ctx = await b.newContext({
        viewport: { width, height },
        screen: { width, height: height + 160 },
        deviceScaleFactor,
        locale: 'en-US',
      }),
      page = await ctx.newPage(),
      room = app.use(name);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
    page.on('console', (m) => /webgl|gl_|context/i.test(m.text()) && errors.push(m.text().slice(0, 200)));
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
    await page.addInitScript(() => {
      const G = (globalThis.GL = { made: [], lost: [], draws: [], sizes: [], asks: 0, there: 0 }),
        at = () => Math.round(performance.now()),
        P = WebGL2RenderingContext.prototype;
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (k, o) {
        const c = get.call(this, k, o);
        if (k === 'webgl2' && !this.__seen) {
          this.__seen = 1;
          G.made.push([at(), c ? 'ok' : 'null', this.className]);
          this.addEventListener('webglcontextlost', () => G.lost.push(at()));
        }
        return c;
      };
      const d = P.drawArraysInstanced;
      P.drawArraysInstanced = function (...a) {
        G.draws.push([at(), a[3], this.canvas.width, this.canvas.height]);
        return d.apply(this, a);
      };
      const q = P.getProgramParameter;
      P.getProgramParameter = function (p, n) {
        const r = q.call(this, p, n);
        if (n === 0x91b1) {
          G.asks++;
          if (r) G.there ||= at();
        }
        return r;
      };
    });
    const row = { how, name, size };
    try {
      await page.goto(`http://localhost:${PORT}${room.url}`, { timeout: 30000 });
      for (const s of [6, 12]) {
        // Measure the first rendered frame at 6 and 12 seconds from navigation, independent of screenshot time.
        await page.waitForFunction((at) => performance.now() >= at, s * 1000, { polling: 'raf' });
        row[s] = await page.evaluate(() => {
          const GL = globalThis.GL,
            c = document.querySelector('canvas.pool'),
            g = c?.getContext('webgl2');
          return {
            cls: c?.className,
            w: c?.width,
            h: c?.height,
            cw: c?.clientWidth,
            ch: c?.clientHeight,
            lost: g?.isContextLost(),
            err: g?.getError(),
            made: GL.made,
            lostAt: GL.lost,
            draws: GL.draws.length,
            first: GL.draws[0],
            last: GL.draws.at(-1),
            asks: GL.asks,
            there: GL.there,
            dpr: devicePixelRatio,
          };
        });
        await page.screenshot({ path: `${out}/${how}-${size}-${name}-${s}.png`, timeout: 30000 });
      }
    } catch (e) {
      row.stopped = String(e).slice(0, 200);
    }
    row.errors = errors.slice(0, 4);
    all.push(row);
    console.log(JSON.stringify(row));
    await ctx.close();
  }
  await b.close();
}
writeFileSync(`${out}/said.json`, JSON.stringify(all, null, 1));
app.close();
process.exit(0);
