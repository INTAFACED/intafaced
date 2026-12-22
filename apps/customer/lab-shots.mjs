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
const styleUse = new Set();
// Every selector of every loaded sheet that has an element on this page (states such as :hover are ignored).
const STYLE_USE = () => {
  const hit = [];
  const plain = (s) => s.replace(/::?(hover|focus-visible|focus-within|focus|active|before|after|placeholder|selection|marker|backdrop|disabled|checked|invalid|-webkit-[\w-]+|-moz-[\w-]+)\b(\([^)]*\))?/g, '') || '*';
  const walk = (rules, wide) => {
    for (const r of rules) {
      if (r.selectorText) {
        for (const s of r.selectorText.split(/,(?![^(]*\))/)) {
          const sel = plain(s.trim()).replace(/([>+~]\s*)$/, '$1*').replace(/([>+~\s])(?=[>+~]|$)/g, '$1');
          try { if (document.querySelector(sel)) hit.push(wide + s.trim()); } catch { hit.push('?' + s.trim()); }
        }
      }
      if (r.cssRules?.length) walk(r.cssRules, wide);
    }
  };
  for (const sheet of document.styleSheets) { try { walk(sheet.cssRules, ''); } catch { /* another origin */ } }
  return hit;
};
async function one([raw, width]) {
  const press = /#press=(.*)$/.exec(raw)?.[1];
  const guest = raw.replace(/#press=.*$/, '').endsWith('@guest');
  const path = raw.replace(/#press=.*$/, '').replace(/@guest$/, '');
  const height = { 1024: 768, 1280: 720, 1440: 900, 1710: 1000, 1920: 1080, 2560: 1440 }[width] ?? (width < 1024 ? 844 : 900);
  const ctx = await b.newContext({ baseURL: `http://127.0.0.1:${port}`, viewport: { width, height }, colorScheme: 'dark', reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-US' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [], unanswered = new Set();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text().slice(0, 900)); });
  page.on('requestfailed', (r) => { if (/\.(js|css)/.test(r.url())) errors.push('asset failed: ' + r.url().slice(-80)); });
  const name = (path === '/' ? 'root' : path.replace(/^\//, '').replace(/[/?=&:]+/g, '_')) + (guest ? '_guest' : '') + (press ? '_press_' + press.replace(/[^A-Za-z]+/g, '').slice(-14) : '') + '-' + width;
  try {
    await prepareDemoPage(page, { signedIn: !guest, node: node.url, refusal: REFUSAL, onUnanswered: (c) => unanswered.add(c) });
    await layWorld(page, { signedIn: !guest, world });
    await page.goto(path);
    if (!guest && world !== 'new') {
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
    if (path === '/wallet' && !press) await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click({ timeout: 3000 }).catch(() => {});
    if (press) { await page.locator(press).first().click(); await page.waitForTimeout(2500); }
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
    for (const one of await page.evaluate(STYLE_USE).catch(() => [])) styleUse.add(one);
    if (await page.getByText('This room could not open').count()) errors.unshift('ROOM CRASHED');
    if (process.env.LAB_NAMES !== '0' && path === '/trade' && width >= 1024) { // Markets: at no width may a name, its badge or a figure be cut
      const bad = []; let n = 0;
      for (let w = 1024; w <= 2560; w += w < 1800 ? 8 : 40) { await page.setViewportSize({ width: w, height }); await page.waitForTimeout(30); n++;
        const cut = await page.evaluate(() => { const g = document.querySelector('.mk-grid'), cut = []; if (!g) return ['no table']; for (const tr of g.querySelectorAll('tbody tr[data-row]')) { const td = tr.querySelector('.mk-name')?.closest('td,th') ?? tr.children[0], e = td.getBoundingClientRect(); for (const s of td.querySelectorAll('.mk-namelines *')) { const b = s.getBoundingClientRect(); if (b.width && !s.children.length && (b.right > e.right + 0.5 || s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).display !== 'inline')) cut.push(s.textContent.trim().slice(0, 14)); } } for (const c of g.querySelectorAll('tbody td[data-col]')) if (c.getBoundingClientRect().width && c.scrollWidth > c.clientWidth + 1) cut.push(c.dataset.col + ':' + c.textContent.trim().slice(0, 14)); return [...new Set(cut)]; });
        if (cut.length) bad.push(`${w}: ${cut.slice(0, 4).join(', ')}`); }
      await page.setViewportSize({ width, height }); console.log(`NAMES ${name} ${world}: ${bad.length} of ${n} widths cut something${bad.length ? ' | ' + bad.slice(0, 40).join(' | ') : ''}`); }
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: process.env.FULL === '1' });
    report.push({ raw, width, name, at: new URL(page.url()).pathname, ...fit, errors, unanswered: [...unanswered] });
  } catch (e) { report.push({ raw, width, name, failed: String(e).slice(0, 300), errors, unanswered: [...unanswered] }); await page.screenshot({ path: `${out}/${name}-failed.png` }).catch(() => {}); }
  await ctx.close();
}
const lanes = Number(process.env.LAB_WORKERS ?? 4);
await Promise.all(Array.from({ length: lanes }, async () => { for (let j; (j = jobs.shift()); ) await one(j); }));
for (const bad of report.filter((r) => r.failed || r.errors.some((e) => /^(ROOM CRASHED|asset failed|wallet still)/.test(e)))) { report.splice(report.indexOf(bad), 1); await one([bad.raw, bad.width]); }
await node.close(); await b.close();
report.sort((a, z) => a.name.localeCompare(z.name));
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
writeFileSync(`${out}/style-use.json`, JSON.stringify([...styleUse].sort()));
for (const r of report) console.log(r.failed ? `FAILED ${r.name}: ${r.failed}` : `${r.name}${r.pageOverflowX > 0 ? ' PAGE-OVERFLOW ' + r.pageOverflowX : ''}${r.sideways.length ? ' sideways: ' + r.sideways.join(' | ') : ''}${r.errors.length ? ' ERRORS: ' + r.errors.join(' | ') : ''}${r.unanswered.length ? ' unanswered: ' + r.unanswered.length : ''}`);
