// Every way the old picture leaves, with real input in real Chromium, on a built app. node here/ways.mjs <build> [only]
// Each time a button of the real desk ("Close all", or the order's own) lies exactly under the finger, and the desk's own answer is written down.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
import { is as here, NOTE, only, ready, room } from './where.mjs';
const build = process.argv[2];
if (only === 'why') await import('./why.mjs');
if (only === 'walk') await import('./walk.mjs');
if (only === 'unseen') await import('./unseen.mjs');
const b = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined, args: ['--disable-background-networking'] }), server = await serve(build, { visitor: false });
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', 'true');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const c = await b.newContext({ ...here.how, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
async function open(before, slow = 1) {
  const p = await c.newPage();
  // Where the desk is there before its picture, a slower machine gives the picture its moment.
  if (slow > 1) await (await c.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: slow });
  await livePrices(p, recording, () => recording.at).ready;
  await p.addInitScript(probe);
  if (before) await p.addInitScript(before);
  await p.goto(here.url, { waitUntil: 'commit' });
  return p;
}
let p = await open();
await ready(p);
await wait(5000);
const kept = await p.evaluate(async (NOTE) => {
  const name = () => Object.keys(localStorage).find((k) => k.endsWith(NOTE)), t = performance.now();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  while (!name() && performance.now() - t < 60000) await new Promise((r) => setTimeout(r, 50));
  const note = JSON.parse(localStorage[name()]), blob = await (await caches.match(note.in[1], { cacheName: note.in[0] })).blob();
  const data = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
  return { all: { ...localStorage }, name: name(), note, data };
}, NOTE);
console.log('kept', kept.name.slice(-20), Object.keys(kept.all).filter((k) => /last-/.test(k)).map((k) => k.replace(/[\da-f-]{36}/, '…')).join(', '));
await p.goto('about:blank'); await p.close();
// The note and its file as they were, before each visit. In a second tab, because the file has to be there first.
const other = await c.newPage();
await other.route('**/other', (r) => r.fulfill({ contentType: 'text/html', body: '<title>another tab</title>' }));
await other.goto('/other');
const again = (words) => other.evaluate(async ([{ all, name, note, data }, words]) => {
  localStorage.clear();
  const is = { ...note, boxes: note.boxes.map((one) => ({ ...one, words: words ? one.words * 10 : one.words })) };
  for (const [k, v] of Object.entries(all)) localStorage.setItem(k, k === name ? JSON.stringify(is) : v);
  await caches.delete(note.in[0]);
  await (await caches.open(note.in[0])).put(note.in[1], new Response(await (await fetch(data)).blob()));
}, [kept, words]);
const state = (page) => page.evaluate((real) => {
  const host = document.getElementById('desk-frame'), image = host?.shadowRoot?.querySelector('img[style*="pointer-events"]');
  return { seen: !!image && getComputedStyle(image).opacity !== '0', there: !!image, over: window.__ifcFrame?.over, clip: image ? image.style.clipPath.slice(0, 7) : '', desk: !!document.querySelector(real) };
}, here.real);
// `when`: alone (the desk's own files are held back), coming (the desk is on the page, one box still loads), half (cut).
async function visit(when, happens, { full = false, slow = 1, on = 'close' } = {}) {
  await again(!full);
  const page = await open(`(() => {
    window.__when = ${JSON.stringify(when)};
    const log = (window.__log = []);
    // What the desk's own listeners hear, behind the picture's.
    window.__hear = () => { for (const what of ['keydown', 'keyup', 'click', 'mousedown']) document.addEventListener(what, (e) => { const t = e.composedPath()[0], b = t.closest?.('button'); if (what !== 'click' && what !== 'mousedown') log.push(what + ' ' + e.code + (e.repeat ? ' again' : '')); else if (b) log.push(what + ' BUTTON ' + (b.getAttribute('aria-label') ?? b.textContent).slice(0, 24)); }, true); for (const what of ['pointerdown', 'pointerup']) addEventListener(what, (e) => (window.__press ??= []).push([what.slice(7), Math.round(performance.now()), Math.round(e.timeStamp)]), true); addEventListener('keydown', (e) => (window.__key ??= Math.round(e.timeStamp)), true); };
    window.__hear();
    addEventListener('storage', () => (window.__stored ??= performance.timeOrigin + performance.now()));
    window.__came = []; for (const what of ['resize', 'storage', 'visibilitychange', 'blur', 'wheel', 'scroll', 'touchmove']) addEventListener(what, (e) => window.__came.push(what + (e.key ? ' ' + e.key.slice(-14) : '') + ' ' + innerWidth + 'x' + innerHeight + ' ' + Math.round(performance.now())), true);
    // One box goes on loading as long as this says so.
    window.__hold = ${JSON.stringify(when === 'coming')};
    new MutationObserver(() => {
      const box = document.querySelector('#root .summit .box[data-box^=book] > .boxHost');
      if (window.__hold && box && !box.querySelector(':scope > .pending.held')) { const p = document.createElement('div'); p.className = 'pending held'; box.append(p); setTimeout(() => p.remove(), 480); window.__hold = false; }
    }).observe(document, { childList: true, subtree: true });
  })();`, slow);
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  const cdp = await c.newCDPSession(page);
  const at = await page.waitForFunction(([when, on, here]) => {
    const f = window.__ifcFrame, image = document.getElementById('desk-frame')?.shadowRoot?.querySelector('img[style*="pointer-events"]');
    if (!f || !image) return f?.over ? { late: true } : null;
    const desk = document.querySelector(here.real);
    if (when === 'alone') return desk ? { late: true } : here.free;
    const b = [...document.querySelectorAll(here[on])].find((x) => (on === 'order' ? here.note === 'last' || /^(Buy|Send)$/.test(x.textContent) : /close all|close/i.test(x.getAttribute('aria-label') ?? x.textContent)) && x.getClientRects().length && (() => { const r = x.getBoundingClientRect(); return document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).find((e) => e.id !== 'desk-frame') === x || x.contains(document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).find((e) => e.id !== 'desk-frame')); })());
    if (!b || (when === 'half' ? !image.style.clipPath.startsWith('poly') : f.over)) return f.over && when === 'coming' ? { late: true } : null;
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, button: b.getAttribute('aria-label') ?? b.textContent };
  }, [when, on, here], { timeout: 12000, polling: 'raf' }).then((h) => h.jsonValue(), () => null);
  const got = !at ? 'NO CHANCE' : at.late ? 'TOO LATE' : await happens({ page, cdp, at, other });
  const end = await state(page).catch(() => null), log = await page.evaluate(() => ({ log: window.__log, presses: window.__press, keys: window.__key, came: window.__came, marks: performance.getEntriesByType('mark').filter((e) => /desk-frame/.test(e.name)).map((e) => e.name.slice(11) + ' ' + Math.round(e.startTime)), gone: performance.getEntriesByName('desk-frame-last-over').map((e) => Math.round(e.startTime)), open: [...document.querySelectorAll('dialog[open],[role=dialog]:not([popover]),:popover-open')].filter((d) => d.checkVisibility()).map((d) => d.textContent.slice(0, 40)) })).catch(() => null);
  await page.close();
  return { at: at?.button, got, end, ...log, errors };
}
const touch = (cdp, type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const mouse = (cdp, type, x, y, n = 1) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: n });
const finger = (ms, more = 900) => async ({ page, cdp, at }) => { await touch(cdp, 'touchStart', at.x, at.y); await wait(Math.min(ms, 60)); const during = await state(page); await wait(Math.max(0, ms - 60)); await touch(cdp, 'touchEnd'); await wait(more); return during; };
const press = (ms) => async ({ page, cdp, at }) => { await mouse(cdp, 'mousePressed', at.x, at.y); await wait(Math.min(ms, 60)); const during = await state(page); await wait(Math.max(0, ms - 60)); await mouse(cdp, 'mouseReleased', at.x, at.y); await wait(900); return during; };
const twice = async ({ page, cdp, at }) => { for (const n of [1, 2]) { await mouse(cdp, 'mousePressed', at.x, at.y, n); await wait(40); await mouse(cdp, 'mouseReleased', at.x, at.y, n); await wait(120); } const during = await state(page); await wait(900); return during; };
const KEY = { F: ['KeyF', 70], Shift: ['ShiftLeft', 16], Enter: ['Enter', 13] };
const key = (cdp, type, name, { shift = false, repeat = false } = {}) => cdp.send('Input.dispatchKeyEvent', { type: type === 'down' ? 'keyDown' : 'keyUp', key: name, code: KEY[name][0], windowsVirtualKeyCode: KEY[name][1], modifiers: shift ? 8 : 0, autoRepeat: repeat, ...(name === 'Enter' ? { text: '\r' } : {}) });
const shiftF = (hold) => async ({ page, cdp }) => { await key(cdp, 'down', 'Shift', { shift: true }); await key(cdp, 'down', 'F', { shift: true }); await wait(30); const during = await state(page); for (let t = 0; t < hold; t += 50) { await key(cdp, 'down', 'F', { shift: true, repeat: true }); await wait(50); } await key(cdp, 'up', 'F', { shift: true }); await key(cdp, 'up', 'Shift'); await wait(900); return during; };
const enter = async ({ page, cdp }) => { await key(cdp, 'down', 'Enter'); await wait(30); const during = await state(page); await key(cdp, 'up', 'Enter'); await wait(900); return during; };
const wheel = async ({ page, cdp, at }) => { for (let n = 0; n < 6; n++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 60 }); await wait(16); } const during = await state(page); await wait(900); return during; };
const elsewhere = (change, down) => async ({ page, cdp, at, other }) => {
  if (down) await touch(cdp, 'touchStart', at.x, at.y);
  const from = await other.evaluate(([change, name]) => (new Function('name', `(${change})(name)`)(name), performance.timeOrigin + performance.now()), [String(change), kept.name]);
  // A page hears of another tab only between two of its own tasks. From then on nothing may be seen any more.
  const heard = await page.waitForFunction(() => window.__stored, null, { timeout: 2000, polling: 10 }).then((h) => h.jsonValue(), () => null);
  const during = { ...(await state(page)), heardAfter: heard && Math.round(heard - from) };
  if (down) { await wait(200); await touch(cdp, 'touchEnd'); }
  await wait(900); return during;
};
const signsOut = (name) => { localStorage.removeItem(name); localStorage.removeItem(name.replace(/(last|home)-picture$/, 'last-account')); }, hides = () => localStorage.setItem('intafaced.customer.view.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('intafaced.customer.view.v1') ?? '{}'), hideBalances: true })), changes = (name) => localStorage.setItem(name, localStorage.getItem(name).replace(/"account":"[^"]*"/, '"account":"another"'));
const WAYS = {
  'finger 60 ms': finger(60), 'finger 400 ms': finger(400), 'finger 2.6 s': finger(2600), 'finger that pulls': async ({ page, cdp, at }) => { await touch(cdp, 'touchStart', at.x, at.y); for (let y = 0; y < 200; y += 20) { await touch(cdp, 'touchMove', at.x, at.y - y); await wait(16); } const during = await state(page); await touch(cdp, 'touchEnd'); await wait(900); return during; }, 'mouse 60 ms': press(60), 'mouse 2.6 s': press(2600), 'two clicks': twice,
  'Shift F': shiftF(0), 'Shift F held 2.5 s': shiftF(2500), Enter: enter, wheel,
  'sign-out in another tab': elsewhere(signsOut), 'sign-out in another tab, finger down': elsewhere(signsOut, true),
  'hidden in another tab': elsewhere(hides), 'hidden in another tab, finger down': elsewhere(hides, true),
  'account in another tab': elsewhere(changes), 'account in another tab, finger down': elsewhere(changes, true),
  'nothing (time over)': async ({ page }) => { await wait(1000); const during = await state(page); await wait(1800); return during; },
};
let bad = 0, tries = 0;
const say = (words) => console.log(words.slice(0, 900));
for (const when of ['alone', 'coming', 'half']) for (const [name, happens] of Object.entries(WAYS)) for (const on of /finger \d|mouse 60/.test(name) && when !== 'alone' ? ['close', 'order'] : ['close']) {
  if (only && !`${when} ${name}`.startsWith(only)) continue;
  let r; for (let n = 0; n < 8; n++) { r = await visit(when, happens, { on, slow: [1, 1, 2, 2, 3, 3, 4, 4][n] }); r.slow = n > 1; r.early = typeof r.got !== 'string' && !r.got.there && r.gone?.[0] < (r.presses?.[0]?.[2] ?? r.keys ?? 0); if (r.early) say(`early ${when} ${name}: marks ${r.marks} came ${r.came} presses ${JSON.stringify(r.presses)}`); if (typeof r.got !== 'string' && !r.early) break; if (typeof r.got === 'string') say(`${r.got} ${when} ${name}: marks ${r.marks} came ${r.came}`); }
  const through = (r.log ?? []).filter((x) => /BUTTON/.test(x)).length || r.open?.length, still = r.end?.there, keyed = /Shift|Enter/.test(name) && r.log?.some((x) => /keydown/.test(x)) && when !== 'alone', seen = name.startsWith('nothing') ? false : when !== 'alone' || /another tab/.test(name) ? r.got.seen : false;
  // On Home no such button can be pressed yet before the picture is cut.
  if (r.got === 'TOO LATE' && on === 'order' && when === 'coming' && here.note === 'home') { say(`none  ${when} ${name}: nothing to order with stands there yet`); continue; }
  const fault = typeof r.got === 'string' || through || keyed || seen || (still && !/2\.6/.test(name)) || r.errors.length;
  if (fault) bad++;
  say(`${fault ? 'FAULT' : 'good '} ${when.padEnd(6)} ${name.padEnd(38)} ${r.slow ? 'slower ' : ''}${r.at ? `over "${r.at}"` : ''} during ${JSON.stringify(r.got)}; desk heard ${JSON.stringify(r.log)}; open ${JSON.stringify(r.open)}; end ${JSON.stringify(r.end)}${through ? ' presses ' + JSON.stringify(r.presses) + ' gone ' + r.gone : ''}${fault ? ' marks ' + r.marks + ' came ' + r.came : ''} ${r.errors.join(' ')}`);
}
console.log(bad ? `${bad} faults` : 'no fault');
await b.close(); server.close(); process.exit(process.env.CI && bad ? 1 : 0);
