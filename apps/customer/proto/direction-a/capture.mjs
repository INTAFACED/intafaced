import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const OUT = resolve(process.env.CAPTURE_OUT ?? '/tmp/a-evolution-captures');
const APP = resolve(process.env.APP_DIR ?? '');
const PORT = Number(process.env.CAPTURE_PORT ?? 47341);
const BASE = `http://127.0.0.1:${PORT}`;
const SIZES = [
  [1280, 720],
  [1440, 900],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, [join(APP, 'serve.mjs'), String(PORT)], { stdio: 'inherit' });
process.on('exit', () => server.kill());
for (let i = 0; i < 80; i++) {
  try {
    if ((await fetch(`${BASE}/trade/futures`)).ok) break;
  } catch {}
  await sleep(250);
}

const browser = await chromium.launch();
const ready = async (page) => {
  await page.waitForSelector('.evo-panel', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  await sleep(1500);
};
const setLook = (page, look, strength = 60) =>
  page.evaluate(([l, s]) => localStorage.setItem('evo.look.v1', JSON.stringify({ look: l, strength: s, ownBright: 0 })), [look, strength]);

const shots = [];
for (const [w, h] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/home`);
  await setLook(page, 'titanium');
  for (const [name, path] of [
    ['desk', '/trade/futures'],
    ['markets', '/trade'],
    ['coin-btc', '/coin/BTC'],
    ['home', '/home'],
  ]) {
    await page.goto(`${BASE}${path}`);
    await ready(page);
    const file = `${String(shots.length + 1).padStart(2, '0')}-${name}-${w}.png`;
    await page.screenshot({ path: join(OUT, file) });
    shots.push(file);
  }
  await page.goto(`${BASE}/trade/futures`);
  await ready(page);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('eth', { delay: 60 });
  await sleep(500);
  await page.screenshot({ path: join(OUT, `box-open-${w}.png`) });
  shots.push(`box-open-${w}.png`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Actions for ETH position' }).first().click();
  await sleep(500);
  await page.screenshot({ path: join(OUT, `action-menu-${w}.png`) });
  shots.push(`action-menu-${w}.png`);
  await page.keyboard.press('Escape');
  await setLook(page, 'alpine', 100);
  await page.goto(`${BASE}/trade/futures`);
  await ready(page);
  await page.screenshot({ path: join(OUT, `background-alpine-${w}.png`) });
  shots.push(`background-alpine-${w}.png`);
  await ctx.close();
}

const startFrames = (page) =>
  page.evaluate(() => {
    const t = [];
    window.__frames = t;
    const loop = (now) => {
      t.push(now);
      if (!window.__stopFrames) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
const stopFrames = (page) =>
  page.evaluate(() => {
    window.__stopFrames = true;
    const t = window.__frames;
    const d = t.slice(1).map((v, i) => v - t[i]);
    const sorted = [...d].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const dropped = d.reduce((n, x) => n + Math.max(0, Math.round(x / (1000 / 60)) - 1), 0);
    return {
      frames: t.length,
      seconds: (t[t.length - 1] - t[0]) / 1000,
      p95Ms: +p95.toFixed(2),
      maxMs: +sorted[sorted.length - 1].toFixed(2),
      dropped,
    };
  });

const runs = [];
for (const [w, h] of SIZES) {
  const dir = join(OUT, `video-${w}`);
  rmSync(dir, { recursive: true, force: true });
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: 1,
    recordVideo: { dir, size: { width: w, height: h } },
  });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/home`);
  await setLook(page, 'silk', 70);
  await page.goto(`${BASE}/trade/futures?symbol=SOL-PERP`);
  await ready(page);
  await startFrames(page);
  const step = [];
  const mark = (s) => step.push(s);
  await sleep(1500);
  await page.keyboard.press('Control+k');
  await sleep(400);
  await page.keyboard.type('btc', { delay: 120 });
  await sleep(700);
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/trade\/futures/, { timeout: 10_000 }).catch(() => {});
  await sleep(1800);
  mark(`opened ${page.url()}`);
  const size = page.locator('.evo-ticket input[placeholder="0"]');
  await size.click();
  await page.keyboard.type('0.05', { delay: 150 });
  await sleep(1200);
  await page.keyboard.press('Control+k');
  await sleep(400);
  await page.keyboard.type('eth', { delay: 120 });
  await sleep(700);
  await page.keyboard.press('Enter');
  await sleep(2200);
  mark(
    `peek ${await page
      .locator('.evo-ticket')
      .innerText()
      .then((t) => t.split('\n')[0])} url=${page.url()}`,
  );
  await page.keyboard.press('Escape');
  await sleep(1500);
  mark(`back url=${page.url()} size=${await size.inputValue()}`);
  await page.getByRole('button', { name: /^Review long 0\.05/ }).click();
  await sleep(3000);
  mark(`perp-review ${(await page.locator('.bx-box').innerText()).replace(/\s+/g, ' ').slice(0, 400)}`);
  await page.keyboard.press('Escape');
  await sleep(1200);
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press('f');
  await sleep(2500);
  mark(`close-all-review ${(await page.locator('.bx-box').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
  await page.keyboard.press('Escape');
  await sleep(1200);
  await page.getByRole('button', { name: 'Actions for ETH position' }).first().click();
  await sleep(1000);
  await page.getByText('Close half', { exact: false }).first().click();
  await sleep(2200);
  mark(`review ${(await page.locator('.bx-box').innerText()).split('\n').slice(0, 2).join(' | ')}`);
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.keyboard.press('Escape');
  await sleep(1200);
  await page.getByRole('button', { name: 'Appearance' }).click();
  await sleep(800);
  await page.getByRole('button', { name: 'Alpine Dusk' }).click();
  await sleep(2500);
  await page.keyboard.press('Escape');
  await sleep(1500);
  const timing = await stopFrames(page);
  await ctx.close();
  const webm = readdirSync(dir).find((f) => f.endsWith('.webm'));
  const mp4 = join(OUT, `flow-${w}x${h}.mp4`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(dir, webm), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', mp4]);
  runs.push({ size: `${w}x${h}`, timing, steps: step, mp4 });
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${BASE}/trade/futures`);
await ready(page);
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const k3 = await page.evaluate(async () => {
  const box = () => document.querySelector('.bx-box');
  const shown = () => box()?.checkVisibility({ visibilityProperty: true });
  const out = [];
  for (let i = 0; i < 25; i++) {
    const t0 = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    await new Promise((r) => {
      const tick = () => (shown() ? r() : requestAnimationFrame(tick));
      tick();
    });
    out.push(performance.now() - t0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
  }
  const s = [...out].sort((a, b) => a - b);
  return { n: s.length, medianMs: +s[Math.floor(s.length / 2)].toFixed(1), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(1) };
});
await ctx.close();
await browser.close();
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ shots, runs, k3 }, null, 2));
console.log(JSON.stringify({ shots, runs, k3 }, null, 2));
server.kill();
