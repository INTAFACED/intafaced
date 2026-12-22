// node shots.mjs <port> <outDir> <widths> <paths...>   pictures of the demo account; path options: "@guest" suffix = signed out, "#press=<css>" clicks first
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { layWorld } from './lab-world.mjs';
import { prepareDemoPage, connectDemoWallet, startDemoNode, LOADING } from './tests/demo-world/page.mjs';
const [port, out, widths, ...paths] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const REFUSAL = { code: 'lab.unanswered', message: 'The demo world has no answer for this call.' };
const b = await chromium.launch({ executablePath: process.env.LAB_CHROMIUM, args: ['--disable-accelerated-2d-canvas'] });
const node = await startDemoNode();
const world = process.env.LAB_WORLD ?? 'busy';
const jobs = [];
for (const raw of paths) for (const w of widths.split(',')) jobs.push([raw, Number(w)]);
const report = [];
async function one([raw, width]) {
  const press = /#press=(.*)$/.exec(raw)?.[1];
  const flags = new Set((/#flags=([a-z,]+)/.exec(raw)?.[1] ?? '').split(',').filter(Boolean));
  const bare = raw.replace(/#press=.*$/, '').replace(/#flags=[a-z,]+/, '');
  const guest = bare.endsWith('@guest');
  const path = bare.replace(/@guest$/, '');
  const height = { 1024: 768, 1280: 720, 1440: 900, 1710: 1000, 2560: 1440 }[width] ?? (width < 1024 ? 844 : 900);
  const ctx = await b.newContext({ baseURL: `http://127.0.0.1:${port}`, viewport: { width, height }, colorScheme: 'dark', reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-US' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [], unanswered = new Set();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().slice(0, 900)); });
  page.on('requestfailed', (r) => { if (/\.(js|css)/.test(r.url())) errors.push('asset failed: ' + r.url().slice(-80)); });
  const name = (path === '/' ? 'root' : path.replace(/^\//, '').replace(/[/?=&:]+/g, '_')) + (guest ? '_guest' : '') + (flags.size ? '_' + [...flags].join('_') : '') + (press ? '_press' : '') + '-' + width;
  try {
    await prepareDemoPage(page, { signedIn: !guest, node: node.url, refusal: REFUSAL, onUnanswered: (c) => unanswered.add(c) });
    await layWorld(page, { signedIn: !guest, world });
    const film = [];
    if (flags.has('film')) {
      const t0 = Date.now();
      await page.goto(path, { waitUntil: 'commit' });
      let last = null;
      for (let i = 0; Date.now() - t0 < 9000; i++) {
        const seen = await page.evaluate(() => {
          const keys = [...document.querySelectorAll('button')].filter((b) => /^Connect (Demo Wallet|the one I use|wallet)$/i.test(b.textContent.trim()) && b.checkVisibility());
          const desk = document.querySelector('[data-testid=home-desk]');
          return keys.length + ':' + (desk ? (desk.querySelector('.hd-start-row') ? 'start' : desk.querySelector('.hd-top') ? 'desk' : 'other') : 'none');
        }).catch(() => 'nav');
        if (seen !== last) { film.push(`${Date.now() - t0}ms ${seen}`); last = seen; }
        if ([150, 600, 1500, 3000].some((t) => Math.abs(Date.now() - t0 - t) < 40)) await page.screenshot({ path: `${out}/${name}-t${Date.now() - t0}.png` }).catch(() => {});
        await page.waitForTimeout(25);
      }
    } else await page.goto(path);
    if (!guest && world !== 'new' && !flags.has('nowallet')) {
      const button = page.getByRole('button', { name: /^Connect Demo Wallet$/ }).or(page.getByRole('button', { name: /^Connect the one I use$/ })).first();
      const usual = /^\/(home|index|trade|exchange|wallet|money\/activity|money\/pnl)$/.test(path);
      await button.waitFor({ timeout: usual ? 14000 : 3500 }).catch(() => {});
      for (let i = 0; i < 4 && (await button.isVisible()); i++) {
        await connectDemoWallet(page, { signedIn: true }).catch((e) => i === 3 && errors.push('wallet: ' + String(e).slice(0, 120)));
        await button.waitFor({ state: 'hidden', timeout: 2500 }).catch(() => {});
      }
      if (await page.getByRole('button', { name: /^Connect Demo Wallet$/ }).first().isVisible()) errors.push('wallet still not connected');
    }
    await page.locator(LOADING).first().waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
    if (press) { await page.locator(press).first().click(); }
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.waitForFunction((sel) => ![...document.querySelectorAll(sel + ', #boot-frame')].some((el) => el.checkVisibility()), LOADING, { timeout: 12000 }).catch(() => errors.push('still loading'));
    await page.waitForTimeout(400);
    const fit = await page.evaluate(() => {
      const d = document.documentElement, over = [];
      for (const el of document.querySelectorAll('main *')) {
        const s = getComputedStyle(el);
        if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) over.push((el.className?.baseVal ?? el.className ?? el.tagName).toString().slice(0, 50) + ` ${el.scrollWidth}>${el.clientWidth}`);
      }
      return { pageOverflowX: d.scrollWidth - innerWidth, height: d.scrollHeight, sideways: over.slice(0, 6), palette: document.querySelector('[data-palette]')?.getAttribute('data-palette') ?? null };
    });
    if (await page.getByText('This room could not open').count()) errors.unshift('ROOM CRASHED');
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: process.env.FULL === '1' });
    report.push({ raw, width, name, at: new URL(page.url()).pathname, ...fit, film, errors, unanswered: [...unanswered] });
  } catch (e) { report.push({ raw, width, name, failed: String(e).slice(0, 300), errors, unanswered: [...unanswered] }); await page.screenshot({ path: `${out}/${name}-failed.png` }).catch(() => {}); }
  await ctx.close();
}
const lanes = Number(process.env.LAB_WORKERS ?? 4);
await Promise.all(Array.from({ length: lanes }, async () => { for (let j; (j = jobs.shift()); ) await one(j); }));
for (const bad of report.filter((r) => r.failed || r.errors.some((e) => /^(ROOM CRASHED|asset failed|wallet still)/.test(e)))) { report.splice(report.indexOf(bad), 1); await one([bad.raw, bad.width]); }
await node.close(); await b.close();
report.sort((a, z) => a.name.localeCompare(z.name));
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
for (const r of report) console.log(r.failed ? `FAILED ${r.name}: ${r.failed}` : `${r.name}${r.film?.length ? ' FILM ' + r.film.join(' → ') : ''}${r.pageOverflowX > 0 ? ' PAGE-OVERFLOW ' + r.pageOverflowX : ''}${r.sideways.length ? ' sideways: ' + r.sideways.join(' | ') : ''}${r.errors.length ? ' ERRORS: ' + r.errors.join(' | ') : ''}${r.unanswered.length ? ' unanswered: ' + r.unanswered.length : ''}`);
