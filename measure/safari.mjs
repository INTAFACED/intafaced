// Safari's engine (Playwright's WebKit) on a Mac: does each page open, with its frame, keep a picture and come back to it, without an error? node measure/safari.mjs <dists> <out>
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { webkit } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2);
execSync('node measure/node_modules/playwright-core/cli.js install webkit', { stdio: 'inherit' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const PAGES = { desk: ['/trade/futures', { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 2 }, '.summit', 'last'], home: ['/home', { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 2 }, '.glass', 'home'], phone: ['/home', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }, '.ph', 'home'] };
for (const visitor of [false, true]) for (const [name, [url, how, real, of]] of Object.entries(PAGES)) {
  const server = await serve(path.join(dists, 'new'), { visitor }), b = await webkit.launch(), c = await b.newContext({ ...how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
  for (const turn of ['first', 'back']) {
    const p = await c.newPage(), errors = [];
    p.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 300)));
    await livePrices(p, recording, () => recording.at).ready;
    await p.addInitScript(([real, then]) => {
      const now = Date.now(), zero = performance.now(), D = Date;
      window.__t = {};
      const see = () => {
        const f = document.getElementById('desk-frame'), t = window.__t, at = Math.round(performance.now());
        if (f) t.frame ??= at;
        const F = window.__ifcFrame;
        if (F?.said) t.said ??= at;
        if (F && F.note?.(F.who)) { t.note ??= at; if (!window.__un) { window.__un = true; const n = F.note(F.who); t.sameSign = JSON.parse(n).sign === F.sign(F.who); try { F.unpack(n).here.then(() => (t.unpacked = Math.round(performance.now())), (e) => (t.unpackFailed = String(e).slice(0, 200) + ' ' + Math.round(performance.now()))); } catch (e) { t.unpackThrew = String(e).slice(0, 200); } } }
        const img = f?.shadowRoot?.querySelector('img[style*="pointer-events"]');
        if (img && getComputedStyle(img).opacity !== '0') { t.last ??= at; t.lastEnd = at; }
        if (document.querySelector('#root ' + real)) t.real ??= at;
        if (f && t.real) t.frameEnd = at;
        requestAnimationFrame(see);
      };
      requestAnimationFrame(see);
    }, [real, recording.at]);
    await p.goto(url, { waitUntil: 'commit' });
    if (turn === 'back') for (const ms of [250, 350, 500]) { await wait(ms === 250 ? 250 : 150); await p.screenshot({ path: path.join(out, `safari-${name}-${visitor ? 'visitor' : 'person'}-back-${ms}.png`) }).catch(() => {}); }
    await wait(turn === 'first' ? 9000 : 5000);
    await p.screenshot({ path: path.join(out, `safari-${name}-${visitor ? 'visitor' : 'person'}-${turn}.png`) });
    let kept = null;
    if (turn === 'first') kept = await p.evaluate(async (of) => {
      const key = () => Object.keys(localStorage).find((k) => k.endsWith(`.${of}-picture`)), t = performance.now();
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      while (!key() && performance.now() - t < 9000) await new Promise((r) => setTimeout(r, 50));
      if (!key()) return 'none';
      const note = JSON.parse(localStorage[key()]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob();
      return blob.type + ' ' + Math.round(blob.size / 1000) + ' kB after ' + Math.round(performance.now() - t) + ' ms';
    }, of).catch((e) => 'FAILED ' + String(e).slice(0, 200));
    const t = await p.evaluate(() => ({ ...window.__t, session: Math.round(performance.getEntriesByType('resource').find((e) => e.name.includes('auth.refresh'))?.responseEnd ?? -1), lastJs: performance.getEntriesByType('resource').filter((e) => /\/last-[^/]*\.js/.test(e.name)).map((e) => Math.round(e.responseEnd)), marks: performance.getEntriesByType('mark').filter((e) => /desk-frame/.test(e.name)).map((e) => e.name.slice(10) + ' ' + Math.round(e.startTime)).join() }));
    const ok = !errors.length && t.real && t.frame !== undefined && !(t.frameEnd > t.real + 3500);
    if (!ok) bad++;
    console.log(`${ok ? 'GOOD' : 'FAULT'} SAFARI ${name} ${visitor ? 'visitor' : 'person'} ${turn} ${JSON.stringify(t)} ${kept ? 'kept ' + kept : ''} ${errors.join(' || ')}`);
    // This build of the engine forgets what it keeps once no page of it is open. Safari itself doesn't (cachetest.mjs).
    if (turn === 'back') await p.close();
  }
  await c.close(); await b.close(); server.close();
}
process.exit(bad ? 1 : 0);
