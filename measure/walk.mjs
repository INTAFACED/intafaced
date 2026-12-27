// What somebody lives through: they come back signed in, sign out in a second tab, and come back again. node walk.mjs <build> walk
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
import { is as here, NOTE, ready, room } from './where.mjs';
const out = 'out'; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined, args: ['--disable-background-networking'] }), server = await serve(process.argv[2], { visitor: false });
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', 'true');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const c = await b.newContext({ ...here.how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
let bad = 0;
const must = (what, is, more = '') => { if (!is) bad++; console.log(is ? 'GOOD ' : 'FAULT', what, more); };
async function open(name, url = here.url) {
  const p = await c.newPage(), frames = [], errors = [];
  // Signing out happens on the desk, which needs a larger window.
  if (url !== here.url) await p.setViewportSize({ width: 1536, height: 730 });
  p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await livePrices(p, recording, () => recording.at).ready;
  await p.addInitScript(probe);
  // Every moment in which a picture of theirs could be seen.
  await p.addInitScript(() => { window.__seen = 0; const look = () => { const image = document.getElementById('desk-frame')?.shadowRoot?.querySelector('img[style*="pointer-events"]'); if (image && getComputedStyle(image).opacity !== '0') window.__seen++; requestAnimationFrame(look); }; look(); });
  const cdp = await c.newCDPSession(p);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => (frames.push([metadata.timestamp * 1000, data]), cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})));
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1, maxWidth: 1536, maxHeight: 1688 });
  await p.goto(url, { waitUntil: 'commit' });
  await p.waitForFunction((candles) => (candles ? window.__m?.at.candles : document.querySelector('#root .home')?.textContent.length > 300), url !== '/home', { timeout: 60000, polling: 200 });
  await wait(5500);
  await cdp.send('Page.stopScreencast');
  const zero = await p.evaluate(() => performance.timeOrigin), dir = path.join(out, name);
  fs.mkdirSync(dir, { recursive: true });
  frames.filter(([t]) => t - zero > 0 && t - zero < 1500).forEach(([t, data], i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-${Math.round(t - zero)}.jpg`), Buffer.from(data, 'base64')));
  await p.screenshot({ path: path.join(out, name + '-end.png') });
  return { p, errors };
}
const kept = (p) => p.evaluate(async () => ({ notes: Object.keys(localStorage).filter((k) => /(last|home)-picture$|last-account/.test(k)).map((k) => k.replace(/[\da-f-]{36}/, '…')), files: (await Promise.all((await caches.keys()).filter((k) => /last-picture/.test(k)).map(async (k) => (await (await caches.open(k)).keys()).length))).reduce((a, x) => a + x, 0), seen: window.__seen, words: document.querySelector('#root .foot, #root .who, #root .top')?.textContent.slice(0, 80), money: /9,99\d\.\d\d/.test(document.body.textContent), name: /Sign in|Create an account/.test(document.querySelector('#root')?.textContent ?? '') }));
const leaves = (p) => p.evaluate(async (NOTE) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  const t = performance.now();
  while (!Object.keys(localStorage).some((k) => k.endsWith(NOTE)) && performance.now() - t < 20000) await new Promise((r) => setTimeout(r, 50));
}, NOTE);
async function save(p, name) {
  const data = await p.evaluate(async (NOTE) => { const name = Object.keys(localStorage).find((k) => k.endsWith(NOTE)); if (!name) return null; const note = JSON.parse(localStorage[name]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob(); return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }); }, NOTE);
  if (data) fs.writeFileSync(path.join(out, `${room}-${name}.webp`), Buffer.from(data.split(',')[1], 'base64'));
  return !!data;
}
let one = await open('1-first');
await leaves(one.p); let now = await kept(one.p);
must('a picture is kept of the signed-in desk', now.notes.length === 2 && now.files === 1, JSON.stringify(now));
await save(one.p, 'theirs');
await one.p.close();
one = await open('2-back'); now = await kept(one.p);
must('they come back and see it', now.seen > 0 && now.money && !now.name, JSON.stringify(now));
const two = await open('3-second-tab', '/trade/futures');
await two.p.locator('#root button[aria-label="Trading account"]').first().click();
await two.p.locator('button.signOut').first().click();
await wait(2500);
now = await kept(two.p); must('signed out in the second tab: nothing is kept, no money on the page', !now.notes.length && !now.files && !now.money && now.name, JSON.stringify(now));
await two.p.screenshot({ path: path.join(out, '3-second-tab-signed-out.png') });
now = await kept(one.p); must('the first tab is signed out too, and keeps nothing but a visitor\'s own', now.notes.every((n) => /^intafaced\.next\.visitor\.(last|home)-picture$/.test(n)) && now.files === now.notes.length && !now.money && now.name, JSON.stringify(now));
await one.p.screenshot({ path: path.join(out, '2-back-signed-out.png') });
await wait(9000);
console.log('a visitor\'s own picture', (await save(one.p, 'visitors-own')) ? 'is there' : 'not yet');
await one.p.close(); await two.p.close();
const last = await open('4-again'); now = await kept(last.p);
must('they come back again as a visitor: at most a visitor\'s own picture is seen, and no money', now.notes.every((n) => /^intafaced\.next\.visitor\.(last|home)-picture$/.test(n)) && !now.money && now.name, JSON.stringify(now));
must('no error on any page', ![one, two, last].some((x) => x.errors.length), JSON.stringify([one, two, last].map((x) => x.errors)));
await b.close(); server.close(); process.exit(bad ? 1 : 0);
