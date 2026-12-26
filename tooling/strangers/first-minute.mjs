#!/usr/bin/env node
// Films the desk turning to its recorded hour, on this machine's real Chrome, in the sizes of three screens. Throwaway.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const state = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8')),
  out = process.argv[2],
  front = new URL(state.customerUrl).origin;
fs.mkdirSync(out, { recursive: true });
const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
const DESK = '/trade/futures';
let shots = 0;

async function open(width, height, scale, phone = false, more = {}) {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chrome',
    headless: true,
    viewport: { width, height },
    screen: { width, height },
    deviceScaleFactor: scale,
    ...(phone ? { hasTouch: true, isMobile: true } : {}),
    ...more,
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('pageerror', (e) => console.log('WAY broke', String(e).slice(0, 300)));
  page.on('console', (m) => m.type() === 'error' && console.log('WAY said', m.text().slice(0, 200)));
  return { ctx, page, cdp: await ctx.newCDPSession(page) };
}
async function film({ cdp, page }, name, run) {
  const dir = path.join(out, name),
    rows = [];
  fs.mkdirSync(dir, { recursive: true });
  const { width, height } = page.viewportSize();
  const seen = (f) => {
    const file = `${String(rows.length).padStart(5, '0')}.jpg`;
    rows.push([f.metadata.timestamp, file]);
    fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, 'base64'));
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  };
  cdp.on('Page.screencastFrame', seen);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  try {
    await run();
  } finally {
    await cdp.send('Page.stopScreencast').catch(() => {});
    cdp.off('Page.screencastFrame', seen);
  }
  if (rows.length < 2) return console.log('WAY no frames', name);
  fs.writeFileSync(
    path.join(dir, 'list.txt'),
    rows.map(([t, f], i) => `file '${f}'\nduration ${Math.max(0.001, (rows[i + 1]?.[0] ?? t + 0.5) - t).toFixed(4)}`).join('\n') +
      `\nfile '${rows.at(-1)[1]}'\n`,
  );
  const made = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      'list.txt',
      '-vf',
      'fps=30,pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '19',
      '-movflags',
      '+faststart',
      `../${name}.mp4`,
    ],
    { cwd: dir, encoding: 'utf8' },
  );
  console.log(
    'WAY film',
    name,
    rows.length,
    'frames',
    (rows.at(-1)[0] - rows[0][0]).toFixed(1),
    's',
    made.status,
    made.stderr?.slice(0, 300) ?? made.error?.message,
  );
  if (made.status === 0) fs.rmSync(dir, { recursive: true, force: true });
}
const shot = async (page, name) => {
  await page
    .screenshot({ path: path.join(out, `${name}.png`), animations: 'allow', timeout: 20_000 })
    .catch((e) => console.log('WAY no shot', name, String(e).slice(0, 160)));
  shots++;
};
const step = async (name, run) => {
  const t = Date.now();
  try {
    await run();
    console.log('WAY ok', name, Date.now() - t, 'ms');
  } catch (e) {
    console.log('WAY failed', name, String(e).slice(0, 500));
  }
};
const asks = (page) => page.locator('.curtain[data-at=asks]'),
  over = (page) => page.locator('.curtain[data-at=over]');
const facts = async (page, name) =>
  console.log(
    'WAY facts',
    name,
    JSON.stringify(
      await page.evaluate(() => {
        const c = document.querySelector('.curtain'),
          r = c?.getBoundingClientRect(),
          cut = c
            ? [...c.querySelectorAll('*')]
                .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && e.clientWidth)
                .map((e) => `${e.tagName}.${e.className?.baseVal ?? e.className}:${e.textContent.slice(0, 40)}`)
            : [];
        return {
          url: location.pathname + location.search,
          zoom: getComputedStyle(document.documentElement).zoom,
          css: [innerWidth, innerHeight],
          curtain: r && [r.x, r.y, r.width, r.height].map(Math.round),
          inside: c && [c.clientHeight, c.querySelector('.curtainIn')?.scrollHeight],
          cut,
          focus: document.activeElement?.className,
          boxes: Object.fromEntries(
            [...document.querySelectorAll('.otherTime [data-box], .summit [data-box]')]
              .filter((e) => e.getClientRects().length)
              .map((e) => {
                const b = e.getBoundingClientRect();
                return [e.dataset.box, [b.x, b.y, b.width, b.height].map(Math.round).join()];
              }),
          ),
        };
      }),
    ),
  );

const LAPTOP = [1710, 980, 2],
  WIDE = [5120, 1440, 1];

async function whole(size, tag, key) {
  const it = await open(...size),
    { page } = it;
  await step(`${tag} the desk turns by itself`, async () => {
    await page.goto(front + DESK);
    // The film begins where somebody sees the desk, and not with its loading.
    await page
      .waitForFunction(() => document.querySelector('.summit') && !/Loading candles|Opening/.test(document.body.innerText), null, {
        timeout: 30_000,
        polling: 50,
      })
      .catch((e) => console.log('WAY never drawn', String(e).slice(0, 120)));
    await film(it, `${tag}-film`, async () => {
      await asks(page).waitFor({ timeout: 40_000 });
      await wait(900);
      await facts(page, `${tag} asks`);
      await wait(3200);
      await page.keyboard.press(key);
      await page.locator('.curtain[data-at=runs]').waitFor({ timeout: 20_000 });
      await over(page).waitFor({ timeout: 30_000 });
      await wait(3500);
      await facts(page, `${tag} over`);
    });
  });
  await shot(page, `${tag}-over-${key}`);
  await step(`${tag} back to live`, async () => {
    await page.keyboard.press('Escape');
    await wait(1500);
    await shot(page, `${tag}-back`);
    console.log('WAY after Esc', page.url());
    await page.reload();
    await wait(9000);
    console.log('WAY after a reload', page.url(), 'curtain', await page.locator('.curtain:visible').count());
  });
  await it.ctx.close();
}
async function stills(size, tag) {
  const it = await open(...size),
    { page } = it;
  await step(`${tag} asks`, async () => {
    await page.goto(front + DESK + '?recorded=btc-dec24-1815');
    await asks(page).waitFor({ timeout: 40_000 });
    await wait(2500);
    await shot(page, `${tag}-asks`);
  });
  for (const key of ['1', '2', '3', '4'])
    await step(`${tag} choice ${key}`, async () => {
      await page.keyboard.press(key);
      await page.locator('.curtain[data-at=runs]').waitFor({ timeout: 20_000 });
      await wait(key === '4' ? 6000 : 3500);
      if (key !== '3') await shot(page, `${tag}-runs-${key}`);
      await page.keyboard.press(' ');
      await over(page).waitFor({ timeout: 20_000 });
      await wait(700);
      await shot(page, `${tag}-over-${key}`);
      await page.getByRole('button', { name: 'Another decision' }).click();
      await asks(page).waitFor({ timeout: 10_000 });
      await wait(500);
    });
  await step(`${tag} words that are no address`, async () => {
    await page.keyboard.press('4');
    await page.locator('.curtain[data-at=runs]').waitFor({ timeout: 20_000 });
    await page.keyboard.press(' ');
    await over(page).waitFor({ timeout: 20_000 });
    await page.locator('.curtain input').fill('hello');
    await wait(400);
    await shot(page, `${tag}-no-address`);
    await page.getByRole('button', { name: 'Every dollar' }).click();
    await wait(3000);
    await shot(page, `${tag}-every-dollar`);
  });
  await it.ctx.close();
}
const which = process.argv.slice(3),
  does = (name) => !which.length || which.includes(name);
if (does('laptop')) await whole(LAPTOP, 'laptop', '4');
if (does('stills')) await stills(LAPTOP, 'laptop');
if (does('wide')) await stills(WIDE, 'wide');
if (does('widefilm')) await whole(WIDE, 'wide', '2');
if (does('home'))
  await step('home', async () => {
    for (const [size, tag] of [
      [LAPTOP, 'laptop'],
      [WIDE, 'wide'],
    ]) {
      const { ctx, page } = await open(...size);
      await page.goto(front + '/home');
      await wait(6000);
      await shot(page, `${tag}-home`);
      await ctx.close();
    }
  });
if (does('small'))
  await step('small', async () => {
    for (const [w, h, s] of [
      [1366, 650, 1],
      [1536, 730, 1.25],
      [1920, 960, 1],
      [2560, 1300, 1],
    ]) {
      // One of them as in Bali: every time on the desk has to go with the clock on their wall.
      const { ctx, page } = await open(w, h, s, false, w === 1920 ? { timezoneId: 'Asia/Makassar' } : {});
      await page.goto(front + DESK + '?recorded=btc-dec24-1815');
      await asks(page)
        .waitFor({ timeout: 40_000 })
        .catch(() => {});
      await wait(2000);
      await shot(page, `small-${w}-asks`);
      await facts(page, `small ${w}`);
      await page.keyboard.press('4');
      await page
        .locator('.curtain[data-at=runs]')
        .waitFor({ timeout: 20_000 })
        .catch(() => {});
      await page.keyboard.press(' ');
      await wait(900);
      await shot(page, `small-${w}-over`);
      await ctx.close();
    }
  });
if (does('phone'))
  await step('phone', async () => {
    const it = await open(390, 844, 3, true),
      { page } = it;
    await film(it, 'phone-film', async () => {
      await page.goto(front + '/home');
      await wait(5000);
    });
    await shot(page, 'phone-home');
    await page.goto(front + DESK);
    await wait(5000);
    await shot(page, 'phone-desk-address');
    await page.goto(front + DESK + '?first-minute');
    await wait(4000);
    await shot(page, 'phone-first-minute');
    console.log('WAY phone asked', page.url());
    await it.ctx.close();
  });
if (does('narrow'))
  await step('narrow', async () => {
    for (const [w, h, s] of [
      [1280, 640, 1.5],
      [1100, 700, 1],
      [1024, 700, 1],
      [800, 700, 1],
      [640, 800, 1],
    ]) {
      const { ctx, page } = await open(w, h, s);
      await page.goto(front + DESK + '?recorded=btc-dec24-1815');
      await asks(page)
        .waitFor({ timeout: 40_000 })
        .catch(() => {});
      await wait(2000);
      await shot(page, `narrow-${w}-asks`);
      await facts(page, `narrow ${w}`);
      await page.keyboard.press('4');
      await page
        .locator('.curtain[data-at=runs]')
        .waitFor({ timeout: 20_000 })
        .catch(() => {});
      await wait(2500);
      await shot(page, `narrow-${w}-runs`);
      await page.keyboard.press(' ');
      await wait(900);
      await shot(page, `narrow-${w}-over`);
      await facts(page, `narrow ${w} over`);
      await ctx.close();
    }
  });
if (does('fromfilm'))
  await step('from the film', async () => {
    for (const [tag, ...size] of [
      ['phone', 390, 844, 3, true],
      ['desk', 1536, 730, 1.25, false],
    ]) {
      const { ctx, page } = await open(...size);
      await page.goto(front + '/trade/futures?from=film&place=order&exit=target&layout=2');
      await wait(4000);
      await shot(page, `film-${tag}-1`);
      if (tag === 'phone') {
        await page.mouse.wheel(0, 700);
        await wait(800);
        await shot(page, 'film-phone-2');
        await page.goBack().catch(() => {});
        await wait(2500);
        await shot(page, 'film-phone-back');
        console.log('WAY film phone back', page.url());
      } else {
        await asks(page).waitFor({ timeout: 20_000 });
        await wait(1500);
        await shot(page, 'film-desk-asks');
        await page.keyboard.press('Escape');
        await wait(1800);
        await shot(page, 'film-desk-back');
        console.log('WAY film desk back', page.url());
      }
      await ctx.close();
    }
  });
console.log('WAY done', shots);
process.exit(0);
