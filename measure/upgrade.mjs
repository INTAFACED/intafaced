// Somebody whose last picture was left by the build before: they open the new one at the same address. node measure/upgrade.mjs <dists> <out>
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2), wait = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', 'true');
let bad = 0;
const must = (what, is, more = '') => { if (!is) bad++; console.log(is ? 'GOOD' : 'FAULT', 'UPGRADE', process.platform, what, more); };
for (const [size, how] of [['win', { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25 }], ['mac', { viewport: { width: 1710, height: 980 }, deviceScaleFactor: 2 }]]) for (const who of ['person', 'visitor']) {
  const b = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined, args: ['--disable-background-networking'] });
  let server = await serve(path.join(dists, 'old'), { visitor: who === 'visitor' });
  const { origin } = server, port = +new URL(origin).port, c = await b.newContext({ ...how, baseURL: origin, locale: 'en-US', timezoneId: 'UTC' });
  const open = async (name) => {
    const p = await c.newPage(), errors = []; p.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 300)));
    await livePrices(p, recording, () => recording.at).ready; await p.addInitScript(probe);
    await p.addInitScript(() => { const t = (window.__t = {}); const look = () => { const at = Math.round(performance.now()), image = document.getElementById('desk-frame')?.shadowRoot?.querySelector('img[style*="pointer-events"]'); if (document.querySelector('#root .summit')) t.real ??= at; if (image && getComputedStyle(image).opacity !== '0') { t.last ??= at; t.lastEnd = at; } t.stands = !!document.getElementById('desk-frame'); requestAnimationFrame(look); }; requestAnimationFrame(look); });
    await p.goto('/trade/futures', { waitUntil: 'commit' });
    await p.waitForFunction(() => window.__m?.at.candles, null, { timeout: 60000, polling: 200 }); await wait(5500);
    const t = await p.evaluate(() => window.__t); await p.screenshot({ path: path.join(out, `upgrade-${size}-${who}-${name}.png`) });
    return { p, t, errors };
  };
  const leaves = (p) => p.evaluate(async () => {
    const mine = () => Object.keys(localStorage).find((k) => k.endsWith('.last-picture')), was = mine() && localStorage[mine()], t = performance.now();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));
    while ((!mine() || localStorage[mine()] === was) && performance.now() - t < 30000) await new Promise((r) => setTimeout(r, 50));
    const note = mine() ? JSON.parse(localStorage[mine()]) : null; return note && { first: note.boxes[0].is, boxes: note.boxes.length, fresh: localStorage[mine()] !== was, sign: note.sign.length };
  });
  let one = await open('old'); const left = await leaves(one.p); must(`${size} ${who}: the build before leaves its picture`, left?.fresh, JSON.stringify(left)); await one.p.close();
  server.close(); await wait(300); server = await serve(path.join(dists, 'new'), { visitor: who === 'visitor', port });
  one = await open('new'); must(`${size} ${who}: in the new one it goes away by itself`, !one.t.stands && !(one.t.lastEnd > one.t.real + 2600) && !one.errors.length, JSON.stringify({ ...one.t, errors: one.errors }));
  const now = await leaves(one.p); must(`${size} ${who}: the new one leaves its own`, now?.fresh && now.first.startsWith('.box'), JSON.stringify(now)); await one.p.close();
  one = await open('again'); must(`${size} ${who}: and comes back to it`, one.t.last !== undefined && !one.t.stands && !one.errors.length, JSON.stringify({ ...one.t, errors: one.errors })); await one.p.close();
  await b.close(); server.close();
}
process.exit(bad ? 1 : 0);
