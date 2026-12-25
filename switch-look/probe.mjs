import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { open } from './serve.mjs';
import jpeg from 'jpeg-js';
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
          '.watchrow',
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
              entry.frames.push({ t, shown, covered: !!cover, status, ...(fingerprint !== prev ? { pos } : {}) });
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
    const frames = [],
      ses = await ctx.newCDPSession(p);
    if (record) {
      await p.screenshot({ path: dir + '/home.png' });
      ses.on('Page.screencastFrame', (e) => {
        ses.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
        frames.push({ ts: e.metadata.timestamp * 1000, buf: Buffer.from(e.data, 'base64') });
      });
      await ses.send('Page.startScreencast', { format: 'jpeg', quality: 87, maxWidth: 1920, maxHeight: 914, everyNthFrame: 1 });
      await p.waitForTimeout(480);
    }
    for (const target of ['desk', 'home', 'desk', 'home']) {
      const btn = p.locator(target === 'desk' ? '.glass .door:visible' : '.summit .topbar .brand:visible').first();
      await btn.click();
      await p.waitForFunction((n) => window.events[n]?.done, info.steps?.length ?? 0);
      (info.steps ??= []).push(target);
      if (record && info.steps.length < 3) await p.screenshot({ path: dir + '/' + target + '-settled.png' });
    }
    if (record) await ses.send('Page.stopScreencast');
    info.events = await p.evaluate(() => window.events);
    save(dir + (record ? '/film.json' : '/timing.json'), info);
    for (const e of info.events) {
      const f = e.frames,
        at = f.find((x) => x.shown === e.target),
        ready = f.find((x) => !x.covered && x.shown === e.target);
      console.log(dir, record ? 'film' : 'timing', e.target, at?.t, ready?.t, [...new Set(f.flatMap((x) => x.status))].slice(0, 6));
    }
    if (record && frames.length) {
      const raw = dir + '/raw';
      mkdirSync(raw, { recursive: true });
      const rows = [];
      let last = 0;
      const list = [];
      for (const [i, m] of frames.entries()) {
        const stamp = Math.round(m.ts - frames[0].ts),
          name = i + '.jpg';
        writeFileSync(raw + '/' + name, m.buf);
        const index = info.events.findLastIndex((e) => m.ts >= e.epoch);
        const dt = index < 0 ? null : Math.round(m.ts - info.events[index].epoch);
        const a = jpeg.decode(m.buf, { useTArray: true, formatAsRGBA: false });
        let bright = 0,
          total = 0;
        for (let z = 1; z < a.data.length; z += 39) {
          total++;
          if (a.data[z] > 50) bright++;
        }
        rows.push([i, stamp, index, dt, Math.round((100000 * bright) / total) / 1000]);
        if (i) list.push('duration ' + Math.max(0.01, (stamp - last) / 1000));
        last = stamp;
        list.push('file ' + name);
        if (index >= 0 && [0, 90, 220, 500, 1100, 1900].some((t) => dt >= t && !rows.slice(0, -1).some((r) => r[2] === index && r[3] >= t)))
          writeFileSync(dir + '/leg-' + index + '-' + dt + '.jpg', m.buf);
      }
      list.push('duration 0.55', 'file ' + (frames.length - 1) + '.jpg');
      save(dir + '/frames.json', rows);
      writeFileSync(raw + '/frames.txt', list.join('\n') + '\n');
      const ff = spawnSync(
        'node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe',
        [
          '-v',
          'error',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          raw + '/frames.txt',
          '-vf',
          'pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=30',
          '-an',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '16',
          '-movflags',
          '+faststart',
          dir + '/switch.mp4',
        ],
        { stdio: 'inherit' },
      );
      console.log('video', ff.status, 'frames', frames.length);
      if (ff.status === 0) {
        const fs = await import('node:fs');
        fs.rmSync(raw, { recursive: true });
      }
    }
  } catch (e) {
    console.log(e.name, e.message.split('\n')[0].slice(0, 120));
    await p.screenshot({ path: dir + '/interrupted.png' }).catch(() => {});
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
      await start(app, dir, true);
    } finally {
      app.close();
    }
  }
} finally {
  await browser.close();
}
