// A tab nobody looks at stands on a desk with a window open, so none of its pictures was taken yet. In a second tab they sign out. What does the first one keep then?
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
import { is as here, NOTE, ready, room } from './where.mjs';
const out = 'out'; fs.mkdirSync(out, { recursive: true });
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', 'true');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined, args: ['--disable-background-networking'] });
let bad = 0;
// As Chrome does it: a tab in the background has no frames of its own.
const hides = (p) => p.evaluate(() => {
  const real = window.requestAnimationFrame.bind(window), later = (window.__later = []);
  let n = 1e6; window.requestAnimationFrame = (f) => (later.push(f), n++);
  window.__shows = () => { window.requestAnimationFrame = real; delete document.visibilityState; for (const f of later) real(f); document.dispatchEvent(new Event('visibilitychange')); };
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => document.visibilityState === 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
});
const notes = (p) => p.evaluate((NOTE) => Object.keys(localStorage).filter((k) => k.endsWith(NOTE)).map((k) => k.replace(/[\da-f-]{36}/, 'person')), NOTE);
const picture = (p) => p.evaluate(async (NOTE) => {
  const name = Object.keys(localStorage).find((k) => k.endsWith(NOTE)); if (!name) return null;
  const note = JSON.parse(localStorage[name]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob();
  return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
}, NOTE);
async function run(name, seen) {
  const server = await serve(process.argv[2], { visitor: false });
  const c = await b.newContext({ ...here.how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
  const open = async (url = here.url) => { const p = await c.newPage(); if (url !== here.url) await p.setViewportSize({ width: 1536, height: 730 }); await livePrices(p, recording, () => recording.at).ready; await p.addInitScript(probe); await p.goto(url, { waitUntil: 'commit' }); if (url === here.url) await ready(p); else await p.waitForFunction(() => window.__m?.at.candles && window.__m.at.money, null, { timeout: 60000, polling: 200 }); return p; };
  const one = await open(); await wait(room === 'desk' ? 900 : 2500);
  await one.screenshot({ path: `${out}/${room}-${name}-0-before.png` });
  // Something of theirs is open, so there is no picture yet.
  await one.evaluate((real) => { const d = document.createElement('dialog'); d.id = 'theirs'; document.querySelector(real).append(d); d.setAttribute('open', ''); }, here.real);
  if (!seen) await hides(one);
  await wait(6500); console.log(name, 'nothing kept while a window is open:', JSON.stringify(await notes(one)));
  const two = await open('/trade/futures'); await wait(2500);
  // The moment of signing out, in the first tab: the window closes with it.
  await one.evaluate(() => { document.getElementById('theirs').remove(); });
  await two.locator('#root button[aria-label="Trading account"]').first().click();
  await two.locator('button.signOut').first().click();
  // It would keep a visitor's own picture a little later, and here only the first tab is asked.
  await wait(1200); await two.close();
  for (let t = 0; t < 24; t++) { await wait(500); const now = await notes(one); if (now.includes('intafaced.next.visitor' + NOTE)) break; }
  const is = await notes(one), data = await picture(one);
  console.log(name, 'kept afterwards:', JSON.stringify(is));
  if (data) fs.writeFileSync(`${out}/${room}-${name}-1-kept.${/webp/.test(data.slice(0, 30)) ? 'webp' : 'png'}`, Buffer.from(data.split(',')[1], 'base64'));
  const said = await one.evaluate(() => ({ money: /9,99\d\.\d\d/.test(document.body.textContent), who: /Sign in/.test(document.querySelector('#root')?.textContent ?? '') }));
  console.log(name, 'the page itself says', JSON.stringify(said));
  if (said.money) console.log(name, 'where', await one.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), all = []; while (w.nextNode()) if (/9,99\d/.test(w.currentNode.nodeValue)) { let e = w.currentNode.parentElement; const path = []; for (let x = e; x && path.length < 9; x = x.parentElement) path.push(x.tagName.toLowerCase() + '.' + String(x.className).slice(0, 30) + (x.style.display === 'none' ? '[none]' : '')); all.push([w.currentNode.nodeValue, e.checkVisibility(), path.join(' < ')]); } return JSON.stringify(all.slice(0, 6)); }));
  if (said.money) { bad++; console.log('FAULT', name, 'the page still holds their money while nobody looks at it'); }
  if (!seen && data) { bad++; console.log('FAULT a picture was taken of a desk nobody has seen since'); }
  if (!seen) { console.log(name, 'looked at again, their money is gone after', await one.evaluate(async () => { const t = performance.now(); window.__shows(); let n = 0; while (/9,99\d/.test(document.querySelector('#root').textContent) && performance.now() - t < 5000) { n++; await new Promise((r) => requestAnimationFrame(r)); } return Math.round(performance.now() - t) + ' ms, ' + n + ' pictures'; })); await wait(11000); console.log(name, 'after it was looked at again:', JSON.stringify(await notes(one))); }
  await one.screenshot({ path: `${out}/${room}-${name}-2-page.png` });
  await c.close(); server.close();
}
await run('hidden', false); await run('seen', true);
await b.close(); process.exit(bad ? 1 : 0);
