// node measure/desk.mjs <folder with old and new> <out>: a visitor's first opening of the desk, both builds in turns.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const [dists, out] = process.argv.slice(2);
// slow-first and slow-back: the same with the processor at a quarter of its speed, on one size and one line.
const CPU = process.env.PART?.startsWith('slow-') ? 4 : 1;
if (CPU > 1) Object.assign(process.env, { PART: process.env.PART.slice(5), SIZES: 'win', LINES_MBIT: '10', TIMES: '5', CACHED: '26' });
const AT = CPU > 1 ? ' a quarter of the speed' : '';
fs.mkdirSync(out, { recursive: true });
const SIZES = { win: { viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25 }, mac: { viewport: { width: 1710, height: 980 }, deviceScaleFactor: 2 } };
const only = (process.env.SIZES ?? 'win,mac').split(','), LINES = (process.env.LINES_MBIT ?? '50,10,4').split(',').map(Number), TIMES = +(process.env.TIMES ?? 5);
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', String(process.env.PART === 'back'));
const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking'] });
const servers = {};
for (const which of ['old', 'new']) if (fs.existsSync(path.join(dists, which))) servers[which] = await serve(path.join(dists, which));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const soon = (ms, what) => Promise.race([what, wait(ms).then(() => null)]);
// A browser on a screen that really has that many dots lays out in them. One that only plays such a screen lays out in CSS pixels, and texts stand up to a dot elsewhere.
const REAL = process.env.PART === 'real', browsers = {};
async function realContext(size, server) {
  const { viewport: { width, height }, deviceScaleFactor } = SIZES[size];
  const b = (browsers[size] ??= await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', `--force-device-scale-factor=${deviceScaleFactor}`, `--window-size=${width},${height}`] }));
  const context = await b.newContext({ viewport: null, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
  await context.addInitScript(([w, h]) => { for (const [k, x] of Object.entries({ width: w, height: h, availWidth: w, availHeight: h })) Object.defineProperty(Screen.prototype, k, { configurable: true, get: () => x }); }, [width, height + 134]);
  return context;
}
async function fit(page, size) {
  const { viewport: { width, height } } = SIZES[size], cdp = await page.context().newCDPSession(page);
  for (let n = 0; n < 4; n++) {
    const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
    if (w === width && h === height) return;
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + width - w, height: bounds.height + height - h } });
    await wait(300);
  }
  console.log('the window has', await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]));
}
async function open(which, size, line, { film, hold, trace, server = servers[which], context, again } = {}) {
  context ??= REAL ? await realContext(size, server) : await browser.newContext({ ...SIZES[size], baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
  const page = await context.newPage(), errors = [];
  if (REAL) await fit(page, size);
  page.on('pageerror', (e) => errors.push(String(e.stack ?? e).slice(0, 400)));
  page.on('console', (c) => c.type() === 'error' && errors.push(c.text().slice(0, 200)));
  await livePrices(page, recording, () => recording.at).ready;
  await page.addInitScript(probe);
  let release = () => {};
  if (hold) {
    const free = new Promise((r) => (release = r));
    await page.route(/\/assets\/(?!boot-|no-eval|frame-|page-desk-frame)[^/]+\.js$/, async (route) => (await free, route.continue()));
  }
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  if (again) await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (line) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: (line * 1e6) / 8, uploadThroughput: 1e6 });
  const frames = [];
  if (film) {
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => (frames.push([metadata.timestamp * 1000, data]), cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})));
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1, maxWidth: SIZES[size].viewport.width, maxHeight: SIZES[size].viewport.height });
  }
  if (trace) await browser.startTracing(page, { path: trace, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'loading', 'blink.user_timing', 'cc', 'viz', 'toplevel', 'blink'] });
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await page.goto('/trade/futures', { waitUntil: 'commit' });
  return { page, context, frames, errors, release };
}
const mid = (a) => { const s = a.filter((x) => x !== undefined).sort((x, y) => x - y); return s.length ? Math.round(s[s.length >> 1]) : null; };
if (process.env.STRESS) {
  // Whether the desk comes every time: a machine that stalls does so for both builds.
  const never = { old: [], new: [] };
  for (let n = 1; n <= TIMES; n++) for (const which of n % 2 ? ['old', 'new'] : ['new', 'old']) {
    const { page, context, errors } = await open(which, n % 4 < 2 ? 'mac' : 'win', 50);
    if (!(await page.waitForFunction(() => window.__m?.at.whole, null, { timeout: 15000, polling: 100 }).then(() => true, () => false))) {
      const more = await page.evaluate(() => ({ at: window.__m?.at, now: performance.now(), files: performance.getEntriesByType('resource').map((e) => [e.name.slice(-40), Math.round(e.startTime), Math.round(e.responseEnd)]) })).catch(String);
      never[which].push([n, more, errors, servers[which].open()]);
    }
    await context.close();
  }
  console.log(`STRESS ${process.platform}: of ${TIMES} each, never whole: old ${never.old.length}, new ${never.new.length}`);
  console.log(JSON.stringify(never, null, 1).slice(0, 9000));
  process.exit(0);
}
// Somebody who was here yesterday: the files lie in the browser's cache, and what the desk keeps of them on the device.
const PART = process.env.PART ?? 'all', does = (part) => PART === 'all' || PART === part;
if (does('back')) {
  const people = {};
  for (const which of Object.keys(servers)) people[which] = await serve(path.join(dists, which), { visitor: false });
  const NAMES = ['session', 'first-paint', 'words seen', 'last seen', 'last over seen', 'desk seen', 'money seen', 'rows seen', 'watch seen', 'candles seen', 'lcp'];
  // 0: everything lies in the browser's cache. Otherwise a new version came out since, so all files come again over that line.
  for (const size of only) for (const line of [0, ...LINES]) {
    const got = { old: [], new: [] }; let kept = 0;
    for (let n = 1; n <= (line ? TIMES : +(process.env.CACHED ?? TIMES)); n++) for (const which of n % 2 ? ['old', 'new'] : ['new', 'old']) {
      const first = await open(which, size, 0, { server: people[which] });
      await first.page.waitForFunction(() => window.__m?.at.candles && window.__m.at.money, null, { timeout: 15000, polling: 100 }).catch(async () => console.log('first visit lacks something', which, size, await first.page.evaluate(() => window.__m?.at)));
      await wait(2500);
      if (n === 1 && !line) await first.page.screenshot({ path: path.join(out, `${size}-${which}-left.png`) });
      // They look at another tab, and the desk takes its picture.
      const took = await first.page.evaluate(async () => {
        const name = () => Object.keys(localStorage).find((k) => k.endsWith('.last-picture')), long = [], see = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(Math.round(e.duration))));
        see.observe({ type: 'longtask' });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        const t = performance.now();
        document.dispatchEvent(new Event('visibilitychange'));
        while (!name() && performance.now() - t < 9000) await new Promise((r) => setTimeout(r, 20));
        const ms = Math.round(performance.now() - t);
        await new Promise((r) => setTimeout(r, 300));
        const note = name() ? JSON.parse(localStorage[name()]) : null, got = note && (await caches.match(note.in[1], { cacheName: note.in[0] })), blob = await got?.blob();
        const url = blob && (await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }));
        return { ms, long, kB: Math.round((blob?.size ?? 0) / 1000), picture: note && url ? { ...note, url } : null };
      });
      if (which === 'new' && took.kB) kept++;
      if (n === 1 && !line && took.picture) {
        const { url, ...rest } = took.picture;
        fs.writeFileSync(path.join(out, `${size}-${which}-kept.webp`), Buffer.from(url.split(',')[1], 'base64'));
        console.log('PICTURE', process.platform, size, which, JSON.stringify({ ms: took.ms, long: took.long, kB: took.kB, ...rest, account: undefined }));
      } else if (n <= 3 && which === 'new' && !line) console.log('PICTURE', process.platform, size, which, JSON.stringify({ ms: took.ms, long: took.long, kB: took.kB }));
      await first.page.goto('about:blank');
      await first.page.close();
      const { page, context, frames } = await open(which, size, line, { server: people[which], context: first.context, film: n === 1, again: line > 0, trace: n === 2 && !line && size === 'win' ? path.join(out, `trace-back-${which}.json`) : undefined });
      await page.waitForFunction(() => window.__m?.at['candles seen'] && window.__m.at['money seen'], null, { timeout: 15000, polling: 100 }).catch(() => {});
      if (n === 2 && !line && size === 'win') await browser.stopTracing();
      await wait(n === 1 ? 1500 : 300);
      const at = await page.evaluate(() => { const { at } = window.__m, s = performance.getEntriesByType('resource').find((e) => e.name.includes('auth.refresh')); at.session = s?.responseEnd; return { ...at, kept: Object.keys(localStorage).map((k) => k + ' ' + localStorage[k].length) }; });
      if (n === 1) {
        if (!line) console.log('kept', which, size, at.kept.join(', '));
        const zero = await page.evaluate(() => performance.timeOrigin), dir = path.join(out, `back-${size}-${line}-${which}`);
        fs.mkdirSync(dir, { recursive: true });
        frames.forEach(([t, data], i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-${Math.round(t - zero)}.jpg`), Buffer.from(data, 'base64')));
      }
      got[which].push(at);
      await context.close();
    }
    console.log(`KEPT ${process.platform}${AT} ${size} ${line}: ${kept} of ${got.new.length} came back to a picture, and ${got.new.filter((x) => x['last seen']).length} saw it, ${got.new.filter((x) => x['last seen'] && !(x['last over seen'] < x['desk seen'] - 60)).length} until the desk stood${kept < got.new.length ? ', SO THESE NUMBERS SAY LITTLE' : ''}`);
    if (!line) {
      const turns = got.old.map((one, i) => got.new[i]['desk seen'] - one['desk seen']).filter(Number.isFinite), all = (which) => got[which].map((x) => Math.round(x['desk seen'] ?? NaN)).sort((a, b) => a - b).join(' ');
      console.log(`CACHED ${process.platform}${AT} ${size}: the desk ${mid(got.old.map((x) => x['desk seen']))} -> ${mid(got.new.map((x) => x['desk seen']))}, turn by turn ${mid(turns)} ms (${turns.filter((t) => t > 0).length} of ${turns.length} later); old ${all('old')}; new ${all('new')}`);
    }
    for (const which of ['old', 'new']) console.log(`BACK ${process.platform}${AT} ${size} ${line ? 'new version, ' + line + ' Mbit/s' : 'all in the cache'} ${which}: ` + NAMES.map((name) => `${name} ${mid(got[which].map((x) => x[name])) ?? '-'}`).join(', '));
  }
  for (const [which, s] of Object.entries(people)) console.log(which, 'not recorded:', [...s.missing].slice(0, 12)), s.close();
}
const all = [];
if (does('first') || REAL) {
if (!REAL) {
const NAMES = ['first-paint', 'boot in', 'frame', 'words', 'words seen', 'over', 'desk seen', 'whole seen', 'start in', 'letters in', 'candles', 'lcp'];
for (const size of only) for (const line of LINES) {
  const got = { old: [], new: [] };
  for (let n = 1; n <= TIMES; n++) for (const which of n % 2 ? ['old', 'new'] : ['new', 'old']) {
    if (!servers[which]) continue;
    const { page, context, errors } = await open(which, size, line);
    await page.waitForFunction(() => window.__m?.at['whole seen'], null, { timeout: 15000 }).catch(() => console.log('never whole', which, size, line, errors.slice(0, 3)));
    await page.waitForFunction(() => window.__m?.at.candles, null, { timeout: 2500 }).catch(() => {});
    const m = await page.evaluate(() => { const { at, shift, lcpIs } = window.__m; for (const e of performance.getEntriesByType('resource')) { const n = /\/assets\/(boot|start|inter)-[^/]*\.(js|woff2)$/.exec(e.name)?.[1]; if (n) at[{ boot: 'boot in', start: 'start in', inter: 'letters in' }[n]] ??= e.responseEnd; } return { at, shift, lcpIs }; });
    got[which].push(m.at);
    all.push({ which, size, line, n, ...m, errors });
    await context.close();
  }
  for (const which of ['old', 'new']) if (got[which].length) console.log(`RESULT ${process.platform}${AT} ${size} ${line ? 'new version, ' + line + ' Mbit/s' : 'all in the cache'} ${which}: ` + NAMES.map((name) => `${name} ${mid(got[which].map((x) => x[name])) ?? '-'}`).join(', ') + `   [first paint ${got[which].map((x) => Math.round(x['first-paint'])).join(' ')}; whole ${got[which].map((x) => Math.round(x['whole seen'])).join(' ')}]`);
}
fs.writeFileSync(path.join(out, 'all.json'), JSON.stringify(all, null, 1));
}
// Whether anything moves: the frame's words and boxes beside the desk's own in the moment it takes over.
for (const size of only) {
  const { page, context, errors, release } = await open('new', size, 0, { hold: true });
  const stood = await page.waitForFunction(() => window.__m?.at['words seen'], null, { timeout: 15000 }).then(() => true, () => false);
  await wait(200);
  await page.screenshot({ path: path.join(out, `${size}-frame.png`) });
  const frame = await page.evaluate(() => { const s = document.getElementById('desk-frame')?.shadowRoot; return s ? window.__collect(s) : []; });
  release();
  await page.waitForFunction(() => window.__m.real, null, { timeout: 20000 }).catch(() => {});
  const real = await page.evaluate(() => window.__m.real ?? []);
  const later = await page.evaluate(async () => (await new Promise((r) => setTimeout(r, 1500)), window.__collect(document.querySelector('#root .summit'))));
  await page.screenshot({ path: path.join(out, `${size}-desk.png`) });
  const off = [], look = [];
  for (const one of frame) {
    const same = [...real, ...later].filter((x) => x.is === one.is);
    const near = same.map((x) => [Math.max(...x.b.map((v, i) => Math.abs(v - one.b[i]))), x]).sort((a, b) => a[0] - b[0])[0];
    if (!near || near[0] > 0.02) off.push(`${one.is} ${one.b} ${near ? 'real ' + near[1].b : 'not in the desk'}`);
    else if (near[1].look !== one.look) look.push(`${one.is}: ${one.look} | ${near[1].look}`);
  }
  console.log(`MOVES ${process.platform} ${size}: stood ${stood}, ${frame.length} things in the frame, ${off.length} stand elsewhere, ${look.length} look different; errors ${JSON.stringify(errors.slice(0, 3))}`);
  for (const x of off.slice(0, 40)) console.log('  off  ' + x);
  for (const x of look.slice(0, 20)) console.log('  look ' + x);
  fs.writeFileSync(path.join(out, `${size}-things.json`), JSON.stringify({ frame, real, later }));
  await context.close();
}
}
// Their last picture beside the desk it is of, and the way back, on a real screen.
if (REAL) for (const size of only) {
  const server = await serve(path.join(dists, 'new'), { visitor: false }), first = await open('new', size, 0, { server });
  await first.page.waitForFunction(() => window.__m?.at.candles && window.__m.at.money, null, { timeout: 15000, polling: 100 }).catch(() => console.log('first visit lacks something'));
  await wait(4000);
  const took = await first.page.evaluate(async () => {
    const name = () => Object.keys(localStorage).find((k) => k.endsWith('.last-picture')), t = performance.now();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    while (!name() && performance.now() - t < 9000) await new Promise((r) => setTimeout(r, 20));
    if (!name()) return null;
    const note = JSON.parse(localStorage[name()]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob();
    return { ...note, url: await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }) };
  });
  const shot = path.join(out, `${size}-picture-desk.png`);
  await first.page.screenshot({ path: shot });
  if (took) {
    fs.writeFileSync(path.join(out, `${size}-picture.webp`), Buffer.from(took.url.split(',')[1], 'base64'));
    const moved = await first.page.evaluate(async ([a, b]) => {
      const px = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(i.naturalWidth, i.naturalHeight), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); return { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data }; };
      const A = await px('data:image/png;base64,' + a), B = await px(b), d = devicePixelRatio, off = [];
      let same = 0;
      for (const e of document.querySelectorAll('#root .summit *')) {
        if (![...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) || e.closest('[popover],.ticket,.foot')) continue;
        const range = document.createRange(); range.selectNodeContents(e);
        const r = range.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        if (r.width < 4 || r.height < 4 || !document.elementsFromPoint(x, y).includes(e)) continue;
        const x0 = Math.max(2, Math.floor(r.x * d)), y0 = Math.max(2, Math.floor(r.y * d)), x1 = Math.min(A.w - 2, Math.ceil(r.right * d)), y1 = Math.min(A.h - 2, Math.ceil(r.bottom * d));
        let best = [Infinity];
        for (const [dx, dy] of [[0, 0], ...[-2, -1, 0, 1, 2].flatMap((dy) => [-2, -1, 0, 1, 2].map((dx) => [dx, dy]))]) { let sum = 0;
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += Math.abs(Math.max(...A.d.subarray((y * A.w + x) * 4, (y * A.w + x) * 4 + 3)) - Math.max(...B.d.subarray(((y + dy) * B.w + x + dx) * 4, ((y + dy) * B.w + x + dx) * 4 + 3)));
          if (sum < best[0]) best = [sum, dx, dy]; }
        if (best[1] || best[2]) off.push(`${e.closest('[data-box]')?.dataset.box} "${e.textContent.trim().slice(0, 20)}" ${best[1]},${best[2]}`); else same++;
      }
      return { desk: [A.w, A.h], picture: [B.w, B.h], same, off };
    }, [fs.readFileSync(shot).toString('base64'), took.url]);
    console.log(`SAME ${process.platform} ${size}: dots ${moved.desk} and ${moved.picture}, ${moved.same} texts stand where they stood, ${moved.off.length} elsewhere ${JSON.stringify(moved.off.slice(0, 12))}`);
  } else console.log(`SAME ${process.platform} ${size}: no picture`);
  await first.page.goto('about:blank');
  await first.page.close();
  for (const line of [0, 10]) {
    const { page, frames } = await open('new', size, line, { server, context: first.context, film: true, again: line > 0 });
    await wait(line ? 4500 : 3000);
    const { zero, at } = await page.evaluate(() => ({ zero: performance.timeOrigin, at: window.__m.at })), dir = path.join(out, `last-${size}-${line}`);
    fs.mkdirSync(dir, { recursive: true });
    frames.forEach(([t, data], i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-${Math.round(t - zero)}.jpg`), Buffer.from(data, 'base64')));
    console.log(`LAST ${process.platform} ${size} ${line || 'cache'}: ${JSON.stringify(at)}`);
    await page.close();
  }
  await first.context.close();
  server.close();
}
// Home and the phone: what stands there when, for a visitor and for somebody who was here before.
if (PART === 'rooms') for (const [room, how] of [['home-win', SIZES.win], ['home-mac', SIZES.mac], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }]]) for (const who of ['visitor', 'person']) {
  const both = {};
  for (const which of ['old', 'new']) both[which] = await serve(path.join(dists, which), { visitor: who === 'visitor' });
  for (const line of who === 'visitor' ? [50, 10, 4] : [0, 10]) {
    const got = { old: [], new: [] };
    for (let n = 1; n <= TIMES; n++) for (const which of n % 2 ? ['old', 'new'] : ['new', 'old']) {
      const context = await browser.newContext({ ...how, baseURL: both[which].origin, locale: 'en-US', timezoneId: 'UTC' });
      const go = async (film, slow) => {
        const page = await context.newPage();
        await livePrices(page, recording, () => recording.at).ready;
        await page.addInitScript(probe);
        await page.addInitScript(() => new MutationObserver(() => {
          const room = document.querySelector('#root .glass, #root .ph, #root > *'), at = window.__m.at, now = performance.now();
          if (!room) return;
          at.room ??= now;
          const words = room.textContent.length;
          if (/\$[\d,]+\.\d\d/.test(room.textContent)) at.money2 ??= now;
          if (words > (at.words2 ?? 0) * 1.02) (at.words2 = words), (at.full = now);
        }).observe(document, { childList: true, subtree: true, characterData: true }));
        const cdp = await context.newCDPSession(page), frames = [];
        await cdp.send('Network.enable');
        if (slow) await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        if (slow) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: (slow * 1e6) / 8, uploadThroughput: 1e6 });
        if (film) {
          cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => (frames.push([metadata.timestamp * 1000, data]), cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})));
          await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1, maxWidth: how.viewport.width, maxHeight: how.viewport.height });
        }
        await page.goto('/home', { waitUntil: 'commit' });
        await wait(slow ? 7000 : 4500);
        return { page, frames };
      };
      if (who === 'person') await (await go(false, 0)).page.goto('about:blank');
      const { page, frames } = await go(n === 1, line);
      const { at, zero } = await page.evaluate(() => ({ at: window.__m.at, zero: performance.timeOrigin }));
      got[which].push(at);
      if (n === 1) {
        await page.screenshot({ path: path.join(out, `${room}-${who}-${line}-${which}.png`) });
        const dir = path.join(out, `film-${room}-${who}-${line}-${which}`);
        fs.mkdirSync(dir, { recursive: true });
        frames.forEach(([t, data], i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-${Math.round(t - zero)}.jpg`), Buffer.from(data, 'base64')));
      }
      await context.close();
    }
    for (const which of ['old', 'new']) console.log(`ROOM ${process.platform} ${room} ${who} ${line || 'cache'} ${which}: ` + ['first-paint', 'last seen', 'room', 'money2', 'full', 'lcp'].map((k) => `${k} ${mid(got[which].map((x) => x[k])) ?? '-'}`).join(', '));
  }
  for (const s of Object.values(both)) s.close();
}
// A file that never comes: what stands there, and when the desk does after all.
const once = (wanted) => { let had = false; return (name) => wanted.test(name) && !had && (had = true); };
const HANGS = {
  'the largest file': () => once(/\/assets\/start-.*js$/), 'the first file': () => once(/\/assets\/index-.*js$/), "the desk's own file": () => once(/\/assets\/page-desk-(?!frame).*js$/),
  "the frame's other half": () => once(/\/assets\/frame-.*js$/), 'every file, on every connection': (server) => (name) => server.is.pages < 2 && !/index[.]html|boot-/.test(name), 'nothing, on 0.5 Mbit/s': () => null,
};
if (does('hang')) for (const [what, make] of Object.entries(HANGS)) for (const which of ['old', 'new']) {
  if (!servers[which]) continue;
  const server = await serve(path.join(dists, which)), slow = /0[.]5/.test(what);
  server.is.hangs = make(server);
  const t = Date.now(), { page, context, errors } = await open(which, 'mac', slow ? 0.5 : 10, { server }), name = `hang-${Object.keys(HANGS).indexOf(what)}-${which}`;
  let words = null, said = '';
  const end = Date.now() + (which === 'old' && !slow ? 20000 : 45000);
  let whole = null;
  while (Date.now() < end && whole === null) {
    const at = await soon(1500, page.evaluate(() => ({ line: document.querySelector('#root:empty + .opening')?.textContent.trim(), whole: !!window.__m?.at.whole })).catch(() => null));
    if (at?.line && !/^Opening/.test(at.line) && at.line !== said) { words ??= Date.now() - t; said = at.line; await page.screenshot({ path: path.join(out, name + '.png'), timeout: 4000 }).catch((e) => console.log('no picture', String(e).slice(0, 120))); }
    if (at?.whole) whole = Date.now() - t;
    await wait(50);
  }
  console.log(`HANG ${process.platform} ${what} ${which}: words after ${words ?? '-'} ("${said}"), the desk after ${whole ?? 'NEVER'}, opened ${server.is.pages} times ${JSON.stringify(errors.slice(0, 2))}`);
  if (whole === null) await page.screenshot({ path: path.join(out, name + '-end.png'), timeout: 4000 }).catch(() => {});
  await soon(5000, context.close());
  server.close();
}
if (does('first')) for (const size of only) for (const which of ['old', 'new']) {
  if (!servers[which]) continue;
  const line = +(process.env.FILM_MBIT ?? 10), { page, context, frames } = await open(which, size, line, { film: true });
  await wait(4000);
  const zero = await page.evaluate(() => performance.timeOrigin), dir = path.join(out, `film-${size}-${which}`);
  // performance.timeOrigin is the true clock; the page's own Date isn't.
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach(([at, data], i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(3, '0')}-${Math.round(at - zero)}.jpg`), Buffer.from(data, 'base64')));
  console.log(`FILM ${size} ${which} at ${line} Mbit/s: ${frames.map(([at]) => Math.round(at - zero)).join(' ')}`);
  await context.close();
}
if (does('first')) for (const which of ['old', 'new']) if (servers[which]) {
  const { page, context } = await open(which, 'win', CPU > 1 ? 10 : 50, { trace: path.join(out, `trace-${which}.json`) });
  await page.waitForFunction(() => window.__m?.at['whole seen'], null, { timeout: 15000 }).catch(() => {});
  await browser.stopTracing();
  await context.close();
}
for (const [which, s] of Object.entries(servers)) console.log(which, 'not recorded:', [...s.missing].slice(0, 12));
await soon(5000, Promise.all([browser, ...Object.values(browsers)].map((b) => b.close())));
for (const s of Object.values(servers)) s.close();
process.exit(0);
