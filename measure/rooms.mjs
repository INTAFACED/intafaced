// PART=rooms-<home-win|home-mac|phone> node measure/rooms.mjs <folder with old and new> <out>: how long Home and the phone take to stand, both builds in turns.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
if (process.env.PART === 'rooms-keeps') await import('./cachetest.mjs');
if (process.env.PART === 'rooms-draws') await import('./wkdraw.mjs');
if (/^rooms-safari/.test(process.env.PART)) await import('./safari.mjs');
if (process.env.PART === 'rooms-real') await import('./real.mjs');
if (process.env.PART === 'rooms-upgrade') await import('./upgrade.mjs');
if (process.env.PART === 'rooms-sharp') await import('./sharp.mjs');
if (process.env.PART === 'rooms-facts') await import('./facts.mjs');
const ROOMS = { 'home-win': { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25 }, 'home-mac': { viewport: { width: 1710, height: 980 }, deviceScaleFactor: 2 }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } };
const room = process.env.PART.replace('rooms-', ''), how = ROOMS[room], TIMES = +(process.env.TIMES ?? 3), CACHED = +(process.env.CACHED ?? 20);
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mid = (all) => { const s = all.filter((x) => typeof x === 'number').sort((a, b) => a - b); return s.length ? Math.round(s[s.length >> 1]) : null; };
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', 'true');
function look() {
  const m = window.__m, at = m.at, seen = (name) => { if (at[name] !== undefined) return; at[name] = performance.now(); requestAnimationFrame(() => setTimeout(() => (at[name + ' seen'] = performance.now()))); };
  const r2 = (n) => Math.round(n * 100) / 100;
  const PAIRS = [['img', '.bar .brand svg, .ph .brand svg'], ['nav', '.rail, .ph .dock'], ['.on', '.rail .lens > i, .ph .rooms > i'], ['p svg', '.rail .room svg, .ph .rooms svg'], ['p small', '.rail .room small, .ph .rooms small'], ['.line', '.bar .palette, .ph .say'], ['.line svg', '.bar .palette label .face svg, .ph .say .face svg'], ['.door', '.glass .door'], ['.door rect', '.glass .door rect'], ['.door small', '.glass .door em'], ['b', '.home .hero, .home .aside .pane, .home .mid .pane, .home .own .pane, .ph .ft-entry'], ['strong', '.ph .ft-visitor h2']];
  const places = (root, n) => Object.fromEntries(PAIRS.map((pair) => [pair[0], [...root.querySelectorAll(pair[n])].filter((e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getClientRects().length).map((e) => {
    let r = e.getBoundingClientRect();
    if (/small|em|strong|h2/i.test(e.tagName)) { const range = document.createRange(); range.selectNodeContents(e); r = range.getBoundingClientRect(); }
    const s = getComputedStyle(e);
    return { b: [r.x, r.y, r.width, r.height].map(r2), look: /small|em|strong|h2|svg/i.test(e.tagName) ? s.color : '' };
  })]));
  window.__real = () => places(document, 1);
  let had = null;
  // Which words say that something is still being read, and until when.
  m.read = {};
  setInterval(() => {
    const home = document.querySelector('#root .home'); if (!home) return;
    const w = document.createTreeWalker(home, NodeFilter.SHOW_TEXT), now = Math.round(performance.now());
    while (w.nextNode()) { const one = w.currentNode.parentElement, words = w.currentNode.nodeValue; if (/(^|\D)…\s*$/.test(words) && one.offsetWidth) m.read[(one.getBoundingClientRect().top < innerHeight ? '' : 'below: ') + words.slice(-40)] = now; }
    m.read['charts ' + [...home.querySelectorAll('canvas[width]:not(.pool)')].filter((c) => c.offsetWidth).length + ' words ' + Math.round(home.textContent.length / 50) * 50] = now;
  }, 50);
  new MutationObserver(() => {
    const frame = document.getElementById('desk-frame'), root = document.getElementById('root'), now = performance.now();
    if (frame?.shadowRoot?.querySelector('.home, .phone')) {
      if (frame !== had) { had = frame; new MutationObserver(() => { if (frame.classList.contains('named')) { seen('named'); requestAnimationFrame(() => frame.isConnected && (m.frame = places(frame.shadowRoot, 0))); } }).observe(frame, { attributes: true }); }
      m.frame ??= places(frame.shadowRoot, 0);
    }
    if (!root?.querySelector('.glass, .ph')) return;
    seen('room');
    if (root.querySelector('canvas.pool:is([width], .bare), .bare > canvas.pool')) seen('glass');
    const text = root.textContent;
    if (/\$[\d,]+\.\d\d/.test(text)) seen('money');
    if (text.length > (at.words2 ?? 0) * 1.02) (at.words2 = text.length), (at.full = now);
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['width', 'class'] });
}
const KEYS = ['session', 'first-paint', 'frame seen', 'named seen', 'last seen', 'last over seen', 'over', 'room seen', 'glass seen', 'money seen', 'full', 'lcp'];
async function visit(context, line, film) {
  const page = await context.newPage(), errors = [], frames = [];
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 300)));
  await livePrices(page, recording, () => recording.at).ready;
  await page.addInitScript(probe);
  await page.addInitScript(look);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  if (line) {
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: (line * 1e6) / 8, uploadThroughput: 1e6 });
  }
  if (film) {
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => (frames.push([metadata.timestamp * 1000, data]), cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})));
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1, maxWidth: how.viewport.width * (how.isMobile ? 2 : 1), maxHeight: how.viewport.height * (how.isMobile ? 2 : 1) });
  }
  await page.goto('/home', { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__m?.at['glass seen'], null, { timeout: 20000 }).catch(() => errors.push('no glass'));
  await wait(line ? 3500 : film ? 3000 : 1200);
  return { page, frames, errors };
}
/** They look at another tab, and Home takes its picture. */
const leaves = (page) => page.evaluate(async () => {
  const name = () => Object.keys(localStorage).find((k) => k.endsWith('.home-picture')), was = name() && localStorage[name()], long = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(Math.round(e.duration)))).observe({ type: 'longtask' });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  const t = performance.now(), here = () => name() && localStorage[name()] !== was;
  document.dispatchEvent(new Event('visibilitychange'));
  while (!here() && performance.now() - t < 9000) await new Promise((r) => setTimeout(r, 20));
  const ms = Math.round(performance.now() - t);
  await new Promise((r) => setTimeout(r, 300));
  const note = here() ? JSON.parse(localStorage[name()]) : null, got = note && (await caches.match(note.in[1], { cacheName: note.in[0] })), blob = await got?.blob();
  const url = blob && (await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }));
  return { ms, long, type: blob?.type, kB: Math.round((blob?.size ?? 0) / 1000), url, note: note && { ...note, account: undefined } };
});
const WHO = (process.env.WHO ?? 'visitor,person').split(',');
for (const who of WHO) {
  const both = {};
  for (const which of ['old', 'new']) both[which] = await serve(path.join(dists, which), { visitor: who === 'visitor' });
  for (const line of who === 'visitor' ? [50, 10, 4, 0] : [10, 0]) {
    const got = { old: [], new: [] }, warm = {}; let kept = 0, came = 0;
    const fresh = (which) => browser.newContext({ ...how, baseURL: both[which].origin, locale: 'en-US', timezoneId: 'UTC' });
    for (let n = 1; n <= (line ? TIMES : CACHED); n++) for (const which of n % 2 ? ['old', 'new'] : ['new', 'old']) {
      let context = warm[which];
      if (!context) {
        context = await fresh(which);
        // Whoever comes back, or has everything in the cache, was here before.
        if (who === 'person' || !line) {
          const { page } = await visit(context, 0);
          if (who === 'person') {
            await wait(2500);
            const left = path.join(out, `${room}-${which}-left.png`);
            if (n === 1 && !line) await page.screenshot({ path: left });
            const { url, ...took } = which === 'new' ? await leaves(page) : {};
            if (which === 'new') {
              came++;
              if (took.kB) kept++;
              if (n === 1) console.log(`PICTURE ${process.platform} ${room} ${line}`, JSON.stringify(took));
              if (n === 1 && url) fs.writeFileSync(path.join(out, `${room}-kept.webp`), Buffer.from(url.split(',')[1], 'base64'));
            }
          }
          await page.close();
        }
        if (!line) warm[which] = context;
      }
      const film = n === 1, { page, frames, errors } = await visit(context, line, film);
      const m = await page.evaluate(() => ({ at: window.__m.at, shift: window.__m.shift ?? 0, frame: window.__m.frame, real: window.__real(), zero: performance.timeOrigin, session: performance.getEntriesByType('resource').find((e) => e.name.includes('auth.refresh'))?.responseEnd }));
      m.at.session = m.session;
      got[which].push(m.at);
      if (n <= 2 && who === 'person') console.log(`READ ${process.platform} ${room} ${line || 'cache'} ${which}: over ${Math.round(m.at['last over seen'] ?? 0)} ${JSON.stringify(await page.evaluate(() => window.__m.read))}`.slice(0, 1400));
      if (errors.length) console.log('ERROR', which, who, line, errors.slice(0, 2));
      if (film) {
        const name = `${room}-${who}-${line}-${which}`, dir = path.join(out, 'film-' + name);
        await page.screenshot({ path: path.join(out, name + '.png') });
        fs.mkdirSync(dir, { recursive: true });
        frames.forEach(([t, data], i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-${Math.round(t - m.zero)}.jpg`), Buffer.from(data, 'base64')));
        if (which === 'new') {
          let same = 0; const other = [];
          for (const [is, all] of Object.entries(m.frame ?? {})) all.forEach((one, i) => { const real = m.real[is][i]; if (real && one.b.every((v, k) => Math.abs(v - real.b[k]) < 0.06) && one.look === real.look) same++; else other.push(`${is} ${i}: ${one.b} ${one.look} | ${real ? real.b + ' ' + real.look : 'nothing'}`); });
          console.log(`PLACES ${process.platform} ${room} ${who} ${line}: ${same} the same, ${other.length} not, layout-shift ${m.shift}`, other.join(' ;; '));
        }
      }
      if (!line && who === 'person' && which === 'new') {
        await wait(2500);
        came++;
        if ((await leaves(page)).kB) kept++;
      }
      await page.close();
      if (line) await context.close();
    }
    for (const c of Object.values(warm)) await c.close();
    if (who === 'person') console.log(`KEPT ${process.platform} ${room} ${line || 'cache'}: ${kept} of ${came} pages left a picture, ${got.new.filter((x) => x['last seen']).length} of ${got.new.length} came back to one`);
    for (const which of ['old', 'new']) console.log(`ROOM ${process.platform} ${room} ${who} ${line || 'cache'} ${which}: ` + KEYS.map((k) => `${k} ${mid(got[which].map((x) => x[k])) ?? '-'}`).join(', '));
    if (!line) for (const k of ['room seen', 'glass seen']) {
      const [a, b] = ['old', 'new'].map((which) => got[which].map((x) => x[k])), d = a.map((v, i) => b[i] - v);
      console.log(`CACHED ${process.platform} ${room} ${who} ${k}: ${mid(a)} -> ${mid(b)}, turn by turn ${mid(d)} (${d.filter((v) => v > 0).length} of ${d.length} later)`);
    }
  }
  for (const s of Object.values(both)) { if (s.missing.size) console.log('not recorded:', [...s.missing].slice(0, 6)); s.close(); }
}
// Whoever comes from the film has its own last picture, and never a frame.
for (const place of ['home', 'charts']) {
  const server = await serve(path.join(dists, 'new'), { visitor: true }), context = await browser.newContext({ ...how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' }), page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 300)));
  await livePrices(page, recording, () => recording.at).ready;
  await page.addInitScript(() => { const all = (window.__all = {}); new MutationObserver(() => { for (const id of ['desk-frame', 'film-held', 'film-still']) if (document.getElementById(id)) all[id] ??= Math.round(performance.now()); if (document.querySelector('#root .glass, #root .ph, #root .summit')) all.real ??= Math.round(performance.now()); }).observe(document, { childList: true, subtree: true }); });
  await page.goto(`/?from=film&place=${place}`, { waitUntil: 'commit' });
  await wait(6000);
  const is = await page.evaluate(() => ({ ...window.__all, still: ['desk-frame', 'film-held', 'film-still'].filter((id) => document.getElementById(id)), at: location.pathname + location.search, words: document.querySelector('#root').textContent.length }));
  console.log(`${is['desk-frame'] || errors.length || is.still.length || !is.real ? 'FAULT' : 'GOOD'} FILM ${process.platform} ${room} place=${place} ${JSON.stringify(is)} ${errors}`);
  await page.screenshot({ path: path.join(out, `${room}-from-film-${place}.png`) });
  await context.close(); server.close();
}
await browser.close();
process.exit(0);
