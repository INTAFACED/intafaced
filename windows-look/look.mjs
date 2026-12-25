// Opens every room in the Google Chrome of this machine at the sizes a Windows PC has, keeps the pictures and says what takes up room.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { open } from './serve.mjs';
const [dist, file, out, only = ''] = process.argv.slice(2),
  PORT = 8123,
  AT = `http://localhost:${PORT}`;
mkdirSync(out, { recursive: true });
const app = await open(dist, file, PORT);
// What Chrome leaves a page in a full window: the taskbar, the tabs and the address line are gone.
const SCREENS = {
  100: [1920, 953, 1, 1080],
  125: [1536, 730, 1.25, 864],
  150: [1280, 593, 1.5, 720],
  small: [1366, 641, 1, 768],
  80: [2400, 1191, 0.8, 1350],
};
const browser = await chromium.launch({
  channel: process.env.CHANNEL ?? 'chrome',
  headless: process.env.HEADED !== '1',
  ignoreDefaultArgs: ['--hide-scrollbars'],
});
const said = { chrome: browser.version(), rooms: {} };
const faults = () => {
  const out = [],
    name = (e) =>
      e.tagName.toLowerCase() +
      (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : ''),
    d = document.documentElement;
  if (d.scrollWidth > innerWidth) out.push('page wider than the window: ' + d.scrollWidth);
  if (d.clientWidth < innerWidth) out.push('page scrollbar ' + (innerWidth - d.clientWidth));
  for (const e of document.querySelectorAll('body *')) {
    if (!e.getClientRects().length) continue;
    const s = getComputedStyle(e),
      v = e.offsetWidth - e.clientWidth - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth),
      h = e.offsetHeight - e.clientHeight - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth);
    if (/auto|scroll/.test(s.overflowY) && v > 0.9) out.push(`bar| ${Math.round(v)} ${name(e)} ${s.scrollbarWidth}`);
    if (/auto|scroll/.test(s.overflowX) && h > 0.9) out.push(`bar- ${Math.round(h)} ${name(e)} ${s.scrollbarWidth}`);
  }
  for (const e of document.querySelectorAll('body *')) {
    const s = getComputedStyle(e);
    if (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1 && e.clientWidth)
      out.push(`sideways ${name(e)} ${e.scrollWidth}/${e.clientWidth}`);
  }
  return [...new Set(out)];
};
/** Which letters each text is really drawn with. */
async function letters(page) {
  const cdp = await page.context().newCDPSession(page),
    all = {};
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
    nodeId: root.nodeId,
    selector: 'kbd,button,b,span,small,td,th,p,h1,h2,h3,input,label,i,em,summary,dt,dd,a',
  });
  for (const nodeId of nodeIds.slice(0, 1500)) {
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId }).catch(() => ({ fonts: [] }));
    for (const f of fonts)
      if (!f.isCustomFont) {
        const { object } = await cdp.send('DOM.resolveNode', { nodeId });
        const { result } = await cdp.send('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: 'function(){return this.innerText?.slice(0,40)}',
          returnByValue: true,
        });
        (all[f.familyName] ??= new Set()).add(String(result.value).replace(/\s+/g, ' '));
      }
  }
  return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, [...v].slice(0, 12)]));
}
/** How evenly pictures come for two seconds, and how much of the time the page is busy. */
const smooth = (page) =>
  page.evaluate(async () => {
    const at = [];
    let long = 0;
    const o = new PerformanceObserver((l) => l.getEntries().forEach((e) => (long += e.duration)));
    try {
      o.observe({ type: 'longtask' });
    } catch {}
    await new Promise((ok) => {
      const go = (t) => {
        at.push(t);
        if (t - at[0] > 2000) ok();
        else requestAnimationFrame(go);
      };
      requestAnimationFrame(go);
    });
    o.disconnect();
    const d = at
      .slice(1)
      .map((t, i) => t - at[i])
      .sort((a, b) => a - b);
    return { frames: d.length, median: Math.round(d[d.length >> 1]), worst: Math.round(d.at(-1)), longtasks: Math.round(long) };
  });
const only_ = only.split(',').filter(Boolean);
// What somebody does in a room, for the windows and menus that open there.
const painted = (p) => p.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const ACTS = {
  'desk+short': async (p) => {
    await p.locator('.ticket .side button').filter({ hasText: 'Sell / Short' }).first().click({ timeout: 8000 });
    const word = p.locator('.ticket .orderAction .cta.short .direction').first();
    await word.hover({ timeout: 8000 });
  },
  'desk+press': async (p) => {
    await ACTS['desk+short'](p);
    await p.mouse.down();
  },
  'desk+account': (p) => p.locator('.summit .topbar button[aria-label="Trading account"]').click({ timeout: 8000 }),
  'home+review': (p) => p.locator('.glass .bar input').first().fill('long btc $500 stop 46000', { timeout: 8000 }),
  'home+hover': async (p) => {
    await ACTS['home+review'](p);
    await p
      .locator('.main-do')
      .first()
      .hover({ timeout: 8000, position: { x: 19, y: 16 } });
  },
  'coin+limit': async (p) => {
    await ACTS['coin+long'](p);
    await p.getByRole('tab', { name: 'At a price', exact: true }).first().click({ timeout: 8000 });
    await p.evaluate(() => {
      for (const el of document.querySelectorAll('.s-page')) el.scrollTop = 0;
    });
  },
  'home+tab': async (p) => {
    for (let i = 0; i < 9; i++) {
      await p.keyboard.press('Tab');
      await painted(p);
    }
  },
  'money+tab': async (p) => {
    for (let i = 0; i < 9; i++) {
      await p.keyboard.press('Tab');
      await painted(p);
    }
  },
  'desk+alt': async (p) => {
    await p.keyboard.press('Alt');
    await painted(p);
    await p.keyboard.press('Alt+d');
  },
  'desk+review': async (p) => {
    await p.keyboard.press('b');
    await p.locator('.orderForm input:focus, .orderAction .cta:focus').first().waitFor({ timeout: 8000 });
    await p.keyboard.press('Enter');
  },
  'desk+keys': (p) => p.keyboard.press('?'),
  'desk+search': async (p) => {
    await p.keyboard.press('Control+k');
    await p.locator('.inksearch input:focus').first().waitFor({ timeout: 8000 });
    await p.keyboard.type('long btc $500');
  },
  'desk+desks': (p) => p.locator('[data-desks]').first().click(),
  'desk+add': (p) => p.locator('[data-add]').first().click(),
  'desk+box': (p) => p.keyboard.press('Alt+m'),
  'desk+settings': (p) => p.keyboard.press(','),
  'desk+markets': (p) => p.locator('footer button', { hasText: 'Markets' }).first().click(),
  'coin+long': async (p) => {
    await p.getByRole('button', { name: 'Long', exact: true }).first().click();
    await p.getByRole('button', { name: '$500', exact: true }).first().click();
  },
  'home+search': async (p) => {
    await p.keyboard.press('Control+k');
    await p.locator('.glass .bar input:focus').first().waitFor({ timeout: 8000 });
    await p.keyboard.type('btc');
  },
};
const all = [...Object.keys(app.rooms), ...Object.keys(ACTS)].map((name) => [name, name.split('+')[0]]);
for (const [name, from] of all) {
  const room = app.rooms[from];
  if (only_.length && !only_.includes(name)) continue;
  const mine = (said.rooms[name] = {});
  for (const [size, [width, height, deviceScaleFactor, high]] of Object.entries(SCREENS)) {
    // 80 % is Chrome's own zoom, tried in the rooms that somebody opens first.
    if (size === '80' && !['first', 'desk', 'home', 'money', 'markets'].includes(name)) continue;
    const ctx = await browser.newContext({
      viewport: { width, height },
      screen: { width, height: high },
      deviceScaleFactor,
      locale: 'en-US',
    });
    const page = await ctx.newPage(),
      errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
    try {
      app.use(from);
      // Only the date is the recording's; timers and pictures run as they do for anybody.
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
      // The opening frame is sampled six seconds after navigation across screen sizes.
      await page.waitForFunction(() => performance.now() >= 6000 && document.fonts.status === 'loaded', null, { polling: 'raf' });
      await painted(page);
      if (ACTS[name]) {
        await ACTS[name](page);
        await painted(page);
        await page.evaluate(() =>
          Promise.allSettled(
            document
              .getAnimations()
              .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime < 2000)
              .map((a) => a.finished),
          ),
        );
        await painted(page);
      }
      await page.screenshot({ path: `${out}/${size}-${name}.png`, timeout: 20000 });
      const it = (mine[size] = { faults: await page.evaluate(faults), errors });
      it.surface = await page.evaluate(() =>
        [...document.querySelectorAll('.main-do, .form > .press:not(.quiet), .window .primary, .m-go, .ticket .orderAction .cta')]
          .filter((b) => b.checkVisibility())
          .map((b) => {
            const f = getComputedStyle(b, '::before'),
              rim = getComputedStyle(b, '::after'),
              word = b.querySelector('.direction');
            return {
              label: b.className,
              ink: getComputedStyle(b).color,
              word: word && getComputedStyle(word).color,
              shadow: word && getComputedStyle(word).textShadow,
              active: b.matches(':active'),
              disabled: b.matches(':disabled'),
              blur: f.backdropFilter,
              base: f.backgroundColor,
              rim: rim.maskComposite,
              wake: f.getPropertyValue('--wake'),
              pool: f.getPropertyValue('--light-x'),
            };
          }),
      );
      if (size === '100') {
        it.fonts = await letters(page).catch((e) => String(e).slice(0, 100));
        it.smooth = await smooth(page);
        it.gpu = await page.evaluate(() => {
          const g = document.createElement('canvas').getContext('webgl2');
          const x = g?.getExtension('WEBGL_debug_renderer_info');
          return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'none';
        });
        it.missed = app.missed();
      }
    } catch (e) {
      mine[size] = { stopped: String(e).slice(0, 200), errors };
    }
    await ctx.close();
  }
  console.log(name, JSON.stringify(mine).slice(0, 1500));
}
writeFileSync(`${out}/said.json`, JSON.stringify(said, null, 1));
await browser.close();
app.close();
process.exit(0);
