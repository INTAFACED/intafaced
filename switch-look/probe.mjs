import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { open } from './serve.mjs';
const browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
const vp = { width: 1536, height: 730 };
const save = (path, obj) => writeFileSync(path, JSON.stringify(obj, null, 2));
let port = 8130;
const start = async (app, dir, record) => {
  const room = app.use('home');
  const ctx = await browser.newContext({ viewport: vp, screen: { width: 1536, height: 864 }, deviceScaleFactor: 1.25, locale: 'en-US' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  try {
    await p.addInitScript(
      ({ off, keep }) => {
        const Real = Date,
          now = () => Real.now() + off;
        globalThis.Date = new Proxy(Real, {
          construct: (T, a, N) => Reflect.construct(T, a.length ? a : [now()], N === globalThis.Date ? T : N),
          apply: () => new Real(now()).toString(),
          get: (T, k) => (k === 'now' ? now : Reflect.get(T, k)),
        });
        for (const [k, v] of Object.entries(keep ?? {}))
          try {
            localStorage.setItem(k, v);
          } catch {}
        const vis = (s) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length);
        const box = (e) => {
          const b = e.getBoundingClientRect();
          return [b.x, b.y, b.width, b.height].map((x) => Math.round(x));
        };
        const checks = [
          '.topbar',
          '.foot',
          '.watchrow:not(.labels)',
          '.book .ladder',
          '.book .level:not(.labels)',
          '.book .mid',
          '.openPositions tbody tr',
          '.orders tbody tr',
          '.book .labels',
          '.wallet',
          '.ticket .cta',
          '.ticket .field',
          '.strip',
          '.trades .labels',
          '.risk-row',
          '.risk-row:last-child',
          '.trade-risks',
        ];
        window.events = [];
        document.addEventListener(
          'click',
          (e) => {
            const btn = e.target.closest('.door,.brand');
            if (!btn) return;
            const entry = {
              at: performance.now(),
              epoch: Real.now(),
              target: btn.classList.contains('door') ? 'desk' : 'home',
              frames: [],
            };
            window.events.push(entry);
            let first = null,
              prev;
            function read() {
              const t = Math.round(performance.now() - entry.at);
              const desk = vis('.summit'),
                home = vis('.glass .door'),
                cover = vis('body > div > canvas');
              const shown = desk ? 'desk' : home ? 'home' : 'neither';
              if (shown === entry.target && first === null) first = t;
              const txt = desk?.innerText ?? '';
              const status = [
                ...new Set(
                  txt.match(
                    /\d+\s*(?:s|m|min|h) old|Loading candles…|Exits not checked|Waiting for prices|Prices delayed|Taking longer[^\n]{0,32}|[Ll]oading…/g,
                  ) ?? [],
                ),
              ];
              const pos = {};
              for (const s of checks) {
                const el = vis(s);
                if (el) pos[s] = box(el);
              }
              const fingerprint = JSON.stringify([shown, !!cover, status, pos]);
              const origins =
                status.length && prev !== fingerprint
                  ? [...desk.querySelectorAll('*')]
                      .filter((x) => x.childElementCount === 0 && status.some((s) => x.textContent.includes(s)))
                      .slice(0, 9)
                      .map((x) => [
                        x.textContent.slice(0, 32),
                        x.parentElement.className,
                        x.parentElement.parentElement.className,
                        x.closest('section')?.className,
                      ])
                  : [];
              entry.frames.push({
                t,
                shown,
                depth: vis('.book .asks')?.children.length,
                covered: !!cover,
                status,
                origins,
                ...(fingerprint !== prev ? { pos } : {}),
              });
              prev = fingerprint;
              if (first === null ? t < 7200 : t < first + 2400) requestAnimationFrame(read);
              else entry.done = true;
            }
            requestAnimationFrame(read);
          },
          true,
        );
      },
      { off: room.at - Date.now(), keep: room.keep },
    );
    await p.goto('http://localhost:' + port + room.url, { waitUntil: 'domcontentloaded' });
    await p.locator('.glass .door:visible').first().waitFor();
    await p.waitForTimeout(4800);
    const risk = () =>
      p.evaluate(() =>
        [...document.querySelectorAll('.risk-rows')]
          .filter((e) => e.offsetWidth)
          .map((e) => {
            const r = e.getBoundingClientRect(),
              a = [...e.children].map((n) => n.getBoundingClientRect());
            return {
              n: a.length,
              h: e.clientHeight,
              scroll: e.scrollHeight,
              top: r.y,
              bottom: r.bottom,
              rows: a.map((x) => [x.y, x.bottom]),
              ancestors: [e.parentElement, e.parentElement.parentElement].map((x) => [
                x.className,
                x.getBoundingClientRect().bottom,
                x.scrollHeight,
                x.clientHeight,
              ]),
            };
          }),
      );
    const info = {
      chrome: browser.version(),
      risk: await risk(),
      gpu: await p.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2'),
          ext = gl?.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
      }),
    };
    const evidence = [];
    for (const height of [730, 864, 980]) {
      await p.setViewportSize({ width: 1536, height });
      await p.waitForTimeout(500);
      const check = await p.evaluate(async (height) => {
        const list = [...document.querySelectorAll('.risk-rows')].find((x) => x.offsetWidth);
        const rows = [...list.children];
        const first = rows[0].querySelector('small'),
          normal = first.textContent;
        const detail = 'Stop covers part of the position · Liquidation 3% away · May jump at open · High funding';
        const samples = [];
        const measure = () => {
          list.scrollTop = 0;
          const b = list.getBoundingClientRect().bottom;
          const ends = [...list.children].map((row) => row.getBoundingClientRect().bottom - b);
          const gap = Math.min(...ends.map(Math.abs));
          const count = ends.filter((x) => x <= 0.4).length;
          list.scrollTop = list.scrollHeight;
          const end = Math.abs(list.lastElementChild.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom);
          return { gap, end, count, h: list.clientHeight, first: rows[0].getBoundingClientRect().height };
        };
        for (const wrapped of [false, true]) {
          first.textContent = wrapped ? detail : normal;
          for (let n = 1; n <= 12; n++) {
            list.replaceChildren(...Array.from({ length: n }, (_, i) => rows[i] ?? rows[1].cloneNode(true)));
            window.dispatchEvent(new Event('resize'));
            samples.push({ wrapped, n, ...measure() });
          }
        }
        first.textContent = normal;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const short = measure();
        first.textContent = detail;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const tall = measure();
        first.textContent = normal;
        list.replaceChildren(...rows);
        window.dispatchEvent(new Event('resize'));
        return { height, samples, short, tall };
      }, height);
      evidence.push(check);
      console.log(dir, height, 'normal', check.short, 'wrapped', check.tall);
    }
    save(dir + '/row-measure.json', evidence);
    if (
      dir.endsWith('/after') &&
      evidence.some(
        (x) => x.tall.first <= x.short.first || [...x.samples, x.tall, x.short].some((t) => t.gap > 0.55 || t.end > 0.8 || t.count < 1),
      )
    )
      throw Error('a row ended behind the note');
  } catch (e) {
    console.log(e.name, e.message.split('\n')[0].slice(0, 120));

    save(dir + '/interrupted.json', await p.evaluate(() => window.events).catch(() => []));
    process.exitCode = 1;
  } finally {
    await ctx.close();
  }
};
try {
  for (const name of process.argv.slice(2)) {
    const dir = 'out/' + name;
    mkdirSync(dir, { recursive: true });
    port++;
    const app = await open(name, 'rooms.json.gz', port);
    try {
      await start(app, dir, false);
    } finally {
      app.close();
    }
  }
} finally {
  await browser.close();
}
