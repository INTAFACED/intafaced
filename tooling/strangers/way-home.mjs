#!/usr/bin/env node
// Measures, once, how the desk goes Home on this machine's real Google Chrome: press to rest and the longest frame, of the first time, of later ones and of a
// recorded trade's decision. A visitor does it all, so there is no account. It prints which graphics card Chrome draws with first.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const DESK = '.summit .orderForm input';
const mid = (all) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)];

/** In the page: every press notes when the movement began and ended, and every frame until 1.2 s after it. */
const listen = () => {
  if (window.__way) return;
  window.__way = [];
  const over = [...document.body.children].find((e) => e.querySelector(':scope > canvas') && e.style.zIndex === '100');
  let cur = null;
  addEventListener(
    'pointerdown',
    (e) => {
      const me = (cur = { p: e.timeStamp, f: [], long: [] });
      window.__way.push(me);
      const tick = (now) => {
        me.f.push(now);
        const desk = !!document.querySelector('.leaving');
        if (desk && me.over === undefined) me.over = now;
        const glass = document.querySelector('.glass')?.getClientRects().length > 0,
          summit = [...document.querySelectorAll('.summit')].some((x) => x.getClientRects().length > 0);
        if (!glass && !summit) me.none = (me.none ?? 0) + 1;
        if (now - me.p < 15_000 && !(me.end && now - me.end > 1200)) requestAnimationFrame(tick);
        else me.done = true;
      };
      requestAnimationFrame(tick);
    },
    true,
  );
  try {
    new PerformanceObserver((list) => {
      for (const one of list.getEntries()) cur?.long.push([Math.round(one.startTime - cur.p), Math.round(one.duration)]);
    }).observe({ type: 'long-animation-frame' });
  } catch {}
  new MutationObserver(() => {
    if (over.hidden && cur?.start && !cur.end) cur.end = performance.now();
    else if (!over.hidden && cur && !cur.start) cur.start = performance.now();
  }).observe(over, { attributes: true, attributeFilter: ['hidden'] });
};
const read = (page) =>
  page.evaluate(() => {
    const { p, f, start, end, over, long, none } = window.__way.at(-1),
      gaps = (from, to) => Math.max(0, ...f.map((t, i) => (i && t > from && f[i - 1] < to ? t - f[i - 1] : 0))),
      r = Math.round;
    return {
      starts: r(start - p),
      rests: r(end - p),
      frames: f.filter((t) => t >= start && t <= end).length,
      // From the first picture with the desk over Home on: before it nothing moves yet.
      longestMoving: r(gaps(over ?? f.find((t) => t > start) ?? start, end)),
      firstPicture: r((over ?? f.find((t) => t > start) ?? start) - p),
      longestAfter: r(gaps(end, end + 1000)),
      framesAfter: f.filter((t) => t > end && t <= end + 1000).length,
      long: long.filter(([at]) => at < r(end - p) + 1000).slice(0, 8),
      ...(none ? { neither: none } : {}),
    };
  });
const press = async (page, x, y) => {
  await page.mouse.move(x, y);
  await wait(120);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.__way.at(-1)?.done, null, { timeout: 30_000 });
  return read(page);
};
const middle = async (it) => {
  const b = await it.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};

/** One size: `rounds` visitors who each go Home for the first time, one of them then ten times each way, and the recorded trade. */
export async function measure(fresh, url, { width, height, rounds = 3, again = 8, log = console.log }) {
  const name = `${width}x${height}`,
    say = (what, it) => log(`WAY ${name} ${what} ${JSON.stringify(it)}`);
  const firsts = [];
  for (let i = 0; i < rounds; i++) {
    const page = await fresh(width, height);
    await page.goto(`${url}/trade/futures`, { waitUntil: 'domcontentloaded' });
    await page.locator(`${DESK}:visible`).first().waitFor({ timeout: 60_000 });
    await wait(4000);
    await page.evaluate(listen);
    if (!i) {
      const beat = await page.evaluate(
        () =>
          new Promise((done) => {
            const f = [];
            const tick = (t) => (f.push(t) < 90 ? requestAnimationFrame(tick) : done(f.slice(1).map((x, k) => x - f[k])));
            requestAnimationFrame(tick);
          }),
      );
      say('at rest', { frame: Math.round(mid(beat) * 10) / 10, longest: Math.round(Math.max(...beat)) });
    }
    firsts.push(await press(page, 40, 16));
    say(`first out ${i + 1}`, firsts.at(-1));
    if (i === rounds - 1) {
      const ways = { in: [], out: [] };
      for (let k = 0; k < again; k++) {
        ways.in.push(await press(page, ...(await middle(page.locator('.glass .door')))));
        await wait(500);
        ways.out.push(await press(page, 40, 16));
        await wait(500);
      }
      say('first in', ways.in[0]);
      for (const [to, all] of [
        ['in', ways.in.slice(1)],
        ['out', ways.out],
      ])
        say(`later ${to}`, {
          rests: all.map((x) => x.rests),
          middle: mid(all.map((x) => x.rests)),
          longestMoving: all.map((x) => x.longestMoving),
          longestAfter: all.map((x) => x.longestAfter),
        });
    }
    await page.done?.();
  }
  say('first out, middle', { rests: mid(firsts.map((x) => x.rests)), longestMoving: mid(firsts.map((x) => x.longestMoving)) });
  for (let i = 0; i < 2; i++) {
    const page = await fresh(width, height);
    try {
      await page.goto(`${url}/trade/futures`, { waitUntil: 'domcontentloaded' });
      await page.locator(`${DESK}:visible`).first().waitFor({ timeout: 60_000 });
      const take = page.locator('button:visible', { hasText: /Take over this trade| again$/ }).first();
      await take.waitFor({ timeout: 30_000 });
      await wait(2500);
      await take.click({ noWaitAfter: true });
      const nothing = page.locator('.decide button:visible', { hasText: /^Do nothing$/ }).first();
      await nothing.waitFor({ timeout: 30_000 });
      await wait(3000);
      await page.evaluate(listen);
      say(`decision ${i + 1}`, await press(page, ...(await middle(nothing))));
      const there = await page.locator('.glass :is(.rp-done-grid, .rp-race-grid)').count();
      say(`decision ${i + 1} result there`, there);
    } catch (why) {
      say(`decision ${i + 1} failed`, String(why).slice(0, 300));
      await page.shot?.(`decision-${name}`);
    }
    await page.done?.();
  }
}

async function main() {
  const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
  const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')),
    out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    ignoreDefaultArgs: ['--hide-scrollbars', '--disable-gpu'],
    args: ['--disable-backgrounding-occluded-windows', '--window-position=0,0', '--window-size=1536,900'],
  });
  try {
    console.log(`WAY machine ${process.platform} ${process.arch} Chrome ${browser.version()}`);
    const cdp = await browser.newBrowserCDPSession(),
      { gpu } = await cdp.send('SystemInfo.getInfo');
    console.log(`WAY card ${JSON.stringify(gpu.devices.map((d) => [d.vendorString, d.deviceString, d.driverVersion]))}`);
    console.log(
      `WAY drawn with ${JSON.stringify({ renderer: gpu.auxAttributes?.glRenderer, implementation: gpu.auxAttributes?.glImplementationParts, software: gpu.auxAttributes?.softwareRendering })}`,
    );
    console.log(`WAY features ${JSON.stringify(gpu.featureStatus)}`);
    let n = 0;
    const fresh = async (width, height) => {
      const context = await browser.newContext({ viewport: { width, height } }),
        page = await context.newPage();
      page.done = () => context.close();
      page.shot = (what) => page.screenshot({ path: path.join(out, `${what}-${++n}.png`) }).catch(() => undefined);
      return page;
    };
    const look = await fresh(1536, 730);
    await look.goto(`${state.customerUrl}/trade/futures`);
    await look.locator(`${DESK}:visible`).first().waitFor({ timeout: 90_000 });
    await wait(5000);
    await look.shot('desk');
    console.log(
      `WAY page ${JSON.stringify(
        await look.evaluate(() => {
          const gl = document.createElement('canvas').getContext('webgl'),
            info = gl?.getExtension('WEBGL_debug_renderer_info');
          return {
            webgl: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null,
            dpr: devicePixelRatio,
            seen: document.visibilityState,
            cores: navigator.hardwareConcurrency,
          };
        }),
      )}`,
    );
    await look.done();
    for (const [width, height] of [
      [1536, 730],
      [2560, 1300],
      [5120, 1440],
    ])
      await measure(fresh, state.customerUrl, { width, height, rounds: width === 1536 ? 5 : 3 });
  } finally {
    await browser.close();
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((why) => {
    console.error(why?.stack ?? String(why));
    process.exit(1);
  });
