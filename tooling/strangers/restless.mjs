#!/usr/bin/env node
// A restless trader: a script that uses the app the way nobody planned, and says what broke. No model runs in it. The number of a session
// decides its window, its person and every choice, so `--from 217 --count 1` plays 217 again. Prices are live, so what stands on the page
// can differ; what it pressed the first time stands in `steps` of its record.
// It runs beside the practice stack of windows-practice-stack.mjs: play money on this machine, accounts it makes up, no key, no secret.
//   node tooling/strangers/restless.mjs --out <folder> --from 1 --count 10 --at-once 3 [--engine chrome|chromium|webkit] [--shape phone] [--steps 60] [--plant <name>]
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { frame, handles, look, lower, signature, unframe } from './restless-eyes.mjs';
import { accountOf, total, units } from './restless-books.mjs';
import { livelyMarket } from './restless-market.mjs';
import { PLANTS } from './restless-plants.mjs';
import { checkPlay, ownComes, readPlay } from './restless-play.mjs';
import { scrubText } from './scrub.mjs';

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
const wait = (ms) => new Promise((go) => setTimeout(go, ms));

export function dice(seed) {
  let s = (Math.imul(seed, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const by = (pairs) => {
    let at = next() * pairs.reduce((sum, [, w]) => sum + w, 0);
    for (const [one, w] of pairs) if ((at -= w) <= 0) return one;
    return pairs.at(-1)[0];
  };
  return {
    next,
    by,
    pick: (from) => from[Math.floor(next() * from.length)],
    up: (to) => Math.floor(next() * to),
    chance: (p) => next() < p,
  };
}

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
export const SHAPES = {
  'laptop 1366': { width: 1366, height: 641, scale: 1 },
  'laptop 1536': { width: 1536, height: 730, scale: 1.25 },
  'mac 1710': { width: 1710, height: 981, scale: 1 },
  'wide 5120': { width: 5120, height: 1313, scale: 1 },
  phone: { width: 390, height: 844, scale: 2, touch: true },
  'phone in Safari': { width: 390, height: 664, scale: 2, touch: true },
  // Asked for by name only, so that a number keeps the window it always had.
  'small phone': { width: 360, height: 780, scale: 2, touch: true },
};
const WINDOWS = [
  [1366, 641],
  [1536, 730],
  [1710, 981],
  [1920, 950],
  [1180, 720],
  [1280, 593],
  [2560, 1300],
  [960, 913],
  [855, 980],
  [768, 730],
];
const PHRASES = [
  'btc',
  'find a market',
  'buy 100 sol',
  'long eth 50',
  'short btc with 100',
  'close all',
  'am i safe?',
  'sell everything',
  'stop at 5%',
  'what if btc falls 10%',
  'money',
  'withdraw',
  'close half of my btc',
  'gold',
  'xyzzy',
  'where is my money',
  '100',
  'how much did i lose today',
  'cancel all orders',
  'desk',
  'help',
  '🙂',
  'buy',
  '-5',
  'sell 0.0000001 btc',
];
const AMOUNTS = ['50', '100', '10', '25', '0.01', '1', '250', '0', '1000000', '1,000.50', '12,5', '0.000001', '-5', 'abc', '33.333333', ''];
const ROOMS = [
  '/home',
  '/trade',
  '/trade/futures',
  '/money',
  '/money/activity',
  '/money/pnl',
  '/trade/journal',
  '/notifications',
  '/uc/account',
  '/help',
  '/replay',
  '/trade/BTC-PERP',
  '/trade/SOL-PERP',
  '/money/move?do=withdraw',
  '/money/move',
  '/agents',
  '/nowhere-at-all',
];
const FORWARD =
  /^(review|confirm|hold to|allow|agree|continue|go on|open desk|take over|long|short|buy|sell|set|save|use |place|make|try|next|close$|close |half|do it|show|yes)/i;
const MONEY = /^(review|confirm|hold to|allow|agree|long|short|buy|sell|close|half)/i;
const FIELD = /^(input|textarea|textbox|spinbutton|searchbox|combobox)$/;
const SENDS = /^(confirm|hold to|keep holding|send|close|half|sell|buy|flip|reverse|yes|do it|place)/i;
const NEVER = /delete|close (my|your|this) account|remove (my|your) (account|passkey|wallet)|download|upload|take a photo|share|print/i;

const plain = (t) =>
  t
    .replace(/0x[\da-f…]+/gi, '0x#')
    .replace(/[+−-]?\$?\d[\d.,]*[KMB%×x]?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();

function playwright() {
  return createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
}

async function mailedCode(outbox, email, ms = 40_000) {
  for (const until = Date.now() + ms; Date.now() < until; await wait(300)) {
    if (!fs.existsSync(outbox)) continue;
    for (const line of fs.readFileSync(outbox, 'utf8').split('\n').reverse()) {
      if (!line.includes(email)) continue;
      const code = /\b(\d{6})\b/.exec(line.replace(email, ''));
      if (code) return code[1];
    }
  }
  return null;
}

export async function play(
  browser,
  seed,
  { ready, state, out, shape: wanted, kind: asked, steps: most = 60, plant = null, others, engine, market = null, watched = false },
) {
  const d = dice(seed);
  const phoneOnly = d.chance(0.3);
  const shapeName =
    wanted ??
    (phoneOnly
      ? d.pick(['phone', 'phone in Safari'])
      : d.by([
          ['laptop 1366', 3],
          ['laptop 1536', 4],
          ['mac 1710', 3],
          ['wide 5120', 1.2],
        ]));
  const usual = SHAPES[shapeName];
  // `--play-here 1`: the version in which a visitor trades at once, with an account that lives in their browser.
  const playing = arg('play-here') !== null;
  const drawn = d.by([
    ...(playing
      ? [
          ['plays here', 12],
          ['plays, then signs in', 10],
        ]
      : []),
    ['makes an account', 6],
    ['borrows first', 2],
    ['only looks', 1.2],
    ['looks, then makes one', 2],
  ]);
  const kind = asked ?? drawn;
  // Drawn apart, so that what a number presses stays what it was.
  const more = dice(seed + 100_000);
  const slow = engine !== 'webkit' && more.chance(0.12);
  const secondWindow = more.chance(0.35);
  // `--sizes any`: people pull their window to any size, and some faults stand at a few pixels only.
  const free = arg('sizes') === 'any' && !usual.touch;
  const anySize = () => [768 + more.up(1153), 560 + more.up(521)];
  const [w0, h0] = free ? anySize() : [usual.width, usual.height];
  const shape = { ...usual, width: w0, height: h0 };
  const began = Date.now();
  const at = () => +((Date.now() - began) / 1000).toFixed(1);
  const rec = {
    seed,
    engine,
    os: process.platform,
    shape: shapeName,
    kind,
    plant,
    slow,
    lively: Boolean(market),
    steps: [],
    faults: [],
    notes: {},
    seconds: 0,
  };
  const dir = path.join(out, `s${String(seed).padStart(4, '0')}`);
  fs.mkdirSync(dir, { recursive: true });

  const ctx = await browser.newContext({
    viewport: { width: shape.width, height: shape.height },
    deviceScaleFactor: shape.scale,
    locale: d.by([
      ['en-US', 7],
      ['en-GB', 2],
      ['de-DE', 2],
    ]),
    timezoneId: d.pick(['Asia/Makassar', 'Europe/Berlin', 'America/New_York', 'UTC']),
    reducedMotion: d.chance(0.12) ? 'reduce' : 'no-preference',
    ...(shape.touch ? { hasTouch: true, isMobile: true, ...(engine === 'webkit' ? { userAgent: IPHONE } : {}) } : {}),
  });
  if (plant && PLANTS[plant]?.page) await PLANTS[plant].page(ctx);
  // The size of the screen is the machine's: making the window smaller doesn't change it, and by it the app tells a phone.
  if (!shape.touch)
    await ctx.addInitScript(
      ([w, h]) => {
        for (const [k, v] of Object.entries({ width: w, height: h, availWidth: w, availHeight: h - 40 }))
          Object.defineProperty(Screen.prototype, k, { configurable: true, get: () => v });
      },
      free ? [1920, 1207] : [Math.max(shape.width, 1366), shape.height + 127],
    );
  // Nobody touches the key of this machine: a browser without a window would wait for it for ever. This person says no to it.
  await ctx.addInitScript(() => {
    const no = () =>
      new Promise((_, refuse) =>
        setTimeout(() => refuse(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError')), 900),
      );
    if (navigator.credentials)
      for (const name of ['get', 'create']) Object.defineProperty(navigator.credentials, name, { configurable: true, value: no });
  });
  // A part that comes and goes by itself, for ever: how often the same thing is put in at the same place.
  await ctx.addInitScript(() => {
    const turns = { n: 0, same: new Map() };
    globalThis.__turns = turns;
    const name = (el) => (el?.tagName ? `${el.tagName.toLowerCase()}${[...(el.classList ?? [])].map((c) => `.${c}`).join('')}` : '');
    const watch = () =>
      new MutationObserver((all) => {
        turns.n += all.length;
        if (turns.same.size > 400) return;
        for (const { target, addedNodes } of all)
          for (const one of addedNodes) {
            const k = `${name(target.parentElement)}>${name(target)}|${name(one)} ${(one.textContent ?? '').trim().slice(0, 40)}`;
            turns.same.set(k, (turns.same.get(k) ?? 0) + 1);
          }
      }).observe(document.documentElement, { childList: true, subtree: true });
    if (document.documentElement) watch();
    else document.addEventListener('readystatechange', watch, { once: true });
  });
  // What the page heard last, for a press that got no answer: whether the press arrived, where, and what became of it.
  await ctx.addInitScript(() => {
    const heard = (globalThis.__heard = []);
    const name = (e) => {
      const b = e?.closest?.('button, input, a, section, canvas') ?? e;
      return b?.tagName ? `${b.tagName.toLowerCase()}.${b.className} ${(b.innerText ?? '').replace(/\s+/g, ' ').slice(0, 24)}` : 'the page';
    };
    for (const kind of [
      'touchstart',
      'touchend',
      'touchcancel',
      'pointerdown',
      'pointerup',
      'pointercancel',
      'contextmenu',
      'selectstart',
      'click',
      'popstate',
    ])
      addEventListener(
        kind,
        (e) => {
          heard.push(`${Math.round(performance.now())} ${kind} ${name(e.target)}${e.defaultPrevented ? ' (stopped)' : ''}`);
          if (heard.length > 60) heard.shift();
        },
        true,
      );
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  if (slow) {
    const line = await ctx.newCDPSession(page);
    await line.send('Network.enable');
    await line.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 350,
      downloadThroughput: 190_000,
      uploadThroughput: 90_000,
    });
  }
  // For a session that hung once: where the page's own code stands when it hangs again.
  let debug = null;
  if (watched && engine !== 'webkit') {
    debug = await ctx.newCDPSession(page);
    await debug.send('Debugger.enable');
    await debug.send('Debugger.setSkipAllPauses', { skip: false });
  }
  const who = {
    email: `restless-${seed}-${randomBytes(3).toString('hex')}@local-test.invalid`,
    password: `Restless-${randomBytes(9).toString('base64url')}`,
  };
  const hidden = [who.email, who.password];
  let owner = null;
  let online = true;
  let quiet = 0;
  let popups = 0;
  let pictures = 0;
  const known = new Set();
  const sends = [];
  const submits = [];
  const refusals = {};
  const answers = [];

  const picture = async (name, rects = []) => {
    if (pictures >= 14) return null;
    pictures += 1;
    const file = path.join(dir, `${String(rec.steps.length).padStart(3, '0')}-${name}.jpg`);
    if (rects.length) await page.evaluate(frame, rects).catch(() => {});
    await page.screenshot({ path: file, type: 'jpeg', quality: 70, timeout: 15_000 }).catch(() => {});
    if (rects.length) await page.evaluate(unframe).catch(() => {});
    return path.relative(out, file);
  };
  const fault = async (what, { where = '', words = '', same = '', rects = [], more = '' } = {}) => {
    const key = `${what}|${where}|${same || plain(words).slice(0, 70)}`;
    if (known.has(key)) return;
    known.add(key);
    rec.faults.push({
      what,
      where,
      words: scrubText(String(words), hidden).slice(0, 300),
      same: same || plain(scrubText(String(words), hidden)).slice(0, 90),
      more: scrubText(String(more), hidden).slice(0, 300),
      step: rec.steps.length,
      at: at(),
      path: new URL(page.url()).pathname,
      window: page.viewportSize(),
      picture: await picture(what.replace(/[^a-z]+/gi, '-').slice(0, 30), rects),
    });
  };

  page.on('pageerror', (e) => {
    if (!online || Date.now() < quiet) return;
    if (/ResizeObserver loop/.test(String(e?.message))) return;
    const said = String(e?.stack || e?.message || e?.name || JSON.stringify(e) || e);
    void fault('an error in the page', {
      words: said.split('\n').slice(0, 3).join(' | '),
      same: plain(String(e?.message || said)).slice(0, 90),
    });
  });
  page.on('console', (m) => {
    if (m.type() !== 'error' || !online || Date.now() < quiet) return;
    const t = m.text();
    if (
      /Failed to load resource|net::ERR|the network connection was lost|WebSocket connection|interactive-widget|ResizeObserver loop|due to access control checks|Failed to launch 'otpauth:/i.test(
        t,
      )
    )
      return;
    void fault('an error in the console', { words: t.slice(0, 400), same: plain(t).slice(0, 90) });
  });
  page.on('response', async (res) => {
    const url = new URL(res.url());
    if (!/^\/api\//.test(url.pathname)) return;
    if (/embeddedWallet\.(?:status|create)/.test(url.pathname) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed : [parsed]).map((x) => x?.result?.data?.wallet).find((x) => x?.address);
      if (w && w.address !== owner) {
        owner = w.address;
        hidden.push(owner, owner.toLowerCase());
        others.set(seed, [who.email, owner.toLowerCase()]);
      }
    }
    if (res.status() >= 400) {
      const name = `${res.status()} ${url.pathname.replace(/[\da-f-]{20,}/g, '#')}`;
      refusals[name] = (refusals[name] ?? 0) + 1;
      if (res.status() >= 500 && online && Date.now() > quiet) {
        const words = (await res.text().catch(() => '')).slice(0, 200);
        // While the market's line is cut on purpose this is the honest answer.
        if (market && Date.now() < market.did.cutUntil && (/ExchangeNotAvailable/.test(words) || !words)) return;
        void fault('the server failed', { words: `${name} ${words}`, same: name });
      }
    }
  });
  let playAddress = null;
  page.on('request', (r) => {
    // An account that lives in this browser alone is never named to anybody.
    if (
      playAddress &&
      `${decodeURIComponent(r.url().replace(/%(?![\da-f]{2})/gi, ''))} ${r.postData() ?? ''}`.toLowerCase().includes(playAddress)
    )
      void fault('the play account left the browser', {
        words: `${r.method()} ${new URL(r.url()).pathname}`,
        same: new URL(r.url()).pathname,
      });
    if (playAddress && !owner && r.method() === 'POST' && /venue\/submit|venueAction\.|\/orders?\b/.test(r.url()))
      void fault('an order of the play went out to the service', { words: `${r.method()} ${new URL(r.url()).pathname}`, same: 'sent' });
    if (/\/venue\/submit$/.test(new URL(r.url()).pathname))
      submits.push({ at: Date.now(), key: (r.postDataJSON?.() ?? {}).actionKey ?? '' });
  });
  page.on('popup', (p) => {
    popups += 1;
    setTimeout(() => p.close().catch(() => {}), 1500);
  });
  page.on('dialog', (x) => void x.accept().catch(() => {}));
  page.on('download', () => (popups += 1));
  page.on('filechooser', () => (popups += 1));

  /** Asks the page something. A page that can't answer in ten seconds stands still. */
  const ask = async (fn, given) => {
    for (let i = 0; ; i++) {
      const late = Symbol('late');
      const got = await Promise.race([page.evaluate(fn, given).catch((e) => e), wait(12_000).then(() => late)]);
      if (got === late) {
        await fault('the page stands still', { words: 'nothing answered for 12 seconds', where: new URL(page.url()).pathname });
        await page.reload({ waitUntil: 'commit', timeout: 20_000 }).catch(() => {});
        return null;
      }
      if (!(got instanceof Error)) return got;
      if (i === 4) return null;
      await wait(400);
    }
  };

  let lastPressed = '';
  /** Asks for a sign of life all the time, also while a press is under way: a page that stands still doesn't take one either. */
  let beating = true;
  const beat = (async () => {
    while (beating) {
      const answered = await Promise.race([page.evaluate(() => true).catch(() => true), wait(10_000).then(() => false)]);
      if (!answered && beating && online)
        await fault('the page stands still', { words: 'nothing answered for 10 seconds', where: new URL(page.url()).pathname });
      await wait(1500);
    }
  })();
  /** Two texts in one place are a fault only when the lower one can be seen: without it, the picture has to change. */
  async function shinesThrough(f) {
    const [x, y, width, height] = f.cross;
    if (width < 2 || height < 2) return false;
    const key = `${f.where}|${f.same}`;
    const shot = () => page.screenshot({ clip: { x, y, width, height }, type: 'png', timeout: 8000 }).catch(() => Buffer.alloc(0));
    for (let i = 0; i < 4; i++) {
      const whole = await shot();
      await ask(lower, [key, true]);
      const without = await shot();
      await ask(lower, [key, false]);
      if (whole.equals(await shot())) return !whole.equals(without) && (await differ(whole, without)) > 8;
    }
    return true;
  }
  /** How many points of two pictures differ so far that an eye sees it: an engine may draw the same thing a shade apart. */
  const differ = async (a, b) =>
    (await ask(
      async (both) => {
        const [x, y] = await Promise.all(
          both.map(async (data) => {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const on = document.createElement('canvas').getContext('2d');
            [on.canvas.width, on.canvas.height] = [img.width, img.height];
            on.drawImage(img, 0, 0);
            return on.getImageData(0, 0, img.width, img.height).data;
          }),
        );
        let n = 0;
        for (let i = 0; i < x.length; i += 4) if (Math.max(...[0, 1, 2].map((k) => Math.abs(x[i + k] - y[i + k]))) > 22) n += 1;
        return n;
      },
      [a.toString('base64'), b.toString('base64')],
    )) ?? 99;

  const waiting = new Map();
  let lastPath = '';
  const turnsNow = () =>
    ask(() => {
      const t = globalThis.__turns;
      if (!t) return null;
      const said = { n: t.n, most: [...t.same].sort((a, b) => b[1] - a[1])[0] ?? null };
      t.n = 0;
      t.same.clear();
      return said;
    });
  let countedAt = Date.now();
  /** Nobody presses anything, and still the same part of the page comes and goes many times a second. */
  async function comesToRest() {
    const busy = await turnsNow();
    const since = Math.max(0.3, (Date.now() - countedAt) / 1000);
    countedAt = Date.now();
    if (!busy?.most || busy.most[1] / since < 4) return;
    await wait(1500);
    await turnsNow();
    await wait(1000);
    const still = await turnsNow();
    countedAt = Date.now();
    // Lists of empty places put the same nothing in many times at once: only what goes on for a second longer counts.
    if (!still?.most || still.most[1] < 6) return;
    await wait(1000);
    const again = await turnsNow();
    countedAt = Date.now();
    if (!again?.most || again.most[1] < 6 || again.most[0] !== still.most[0]) return;
    const [where, what] = again.most[0].split('|');
    await fault('the page never comes to rest', {
      where,
      words: `"${what}" came ${again.most[1]} times in one second`,
      same: `never rests ${plain(what)}`,
    });
  }
  /** One look, and a second one for whatever is new: only what both saw is a fault. */
  async function see() {
    const one = await ask(look);
    if (!one) return null;
    await comesToRest();
    const fresh = one.found.filter((f) => !known.has(`${f.kind}|${f.where}|${f.same}`));
    if (fresh.length) {
      await wait(1100);
      let two = await ask(look);
      // What still moves, as a sheet that slides in on a slow machine, or a window that has just changed its size, is looked at once more.
      const spot = (f) => `${f.kind}|${f.where}|${f.same}|${(f.rect ?? []).map((x) => Math.round(x / 4)).join()}`;
      const before = new Set(fresh.map(spot));
      const moves = two?.found.some((f) => fresh.some((x) => x.where === f.where && x.same === f.same) && !before.has(spot(f)));
      if (two && (moves || rec.steps.at(-1)?.act === 'window')) {
        await wait(3000);
        two = await ask(look);
      }
      if (two) {
        const again = new Set(two.found.map((f) => `${f.kind}|${f.where}|${f.same}`));
        for (const f of fresh.filter((x) => again.has(`${x.kind}|${x.where}|${x.same}`)).slice(0, 6)) {
          // Whoever hasn't signed in trades with play money, and it says so. Somebody's own account never does.
          if (playAddress && !owner && /play money/i.test(f.words)) continue;
          // Their own words, shown back as they typed them.
          if (f.kind === 'odd words') {
            const typed = await ask(() =>
              [...document.querySelectorAll('input, textarea')].map((x) => x.value).filter((x) => x.length > 5),
            );
            if (typed?.some((t) => f.words.includes(t))) continue;
          }
          if (f.cross && !(await shinesThrough(f))) continue;
          await fault(f.kind, { where: f.where, words: f.words, same: f.same, more: f.more ?? '', rects: f.rect ? [f.rect] : [] });
        }
      }
    }
    if (one.stopped) await fault('a page stopped', { words: one.stopped, where: one.path });
    if (one.letters < 30 || one.parts === 0) {
      for (let i = 0; i < 16; i++) {
        await wait(500);
        const later = await ask(look);
        if (later && later.letters >= 30 && later.parts > 0) return later;
      }
      await fault('a blank page', { words: `${one.letters} letters after 8 seconds`, where: one.path, same: one.path });
    }
    for (const [n, theirs] of others)
      if (n !== seed)
        for (const t of theirs)
          if (one.text.toLowerCase().includes(t.toLowerCase()))
            await fault("somebody else's data", { words: `shows what belongs to session ${n}`, same: 'other person' });
    const now = Date.now();
    if (one.path !== lastPath || !online) waiting.clear();
    lastPath = one.path;
    const names = new Set(one.waits.map((w) => `${w.where}|${plain(w.words)}`));
    for (const k of [...waiting.keys()]) if (!names.has(k)) waiting.delete(k);
    for (const w of one.waits) {
      const k = `${w.where}|${plain(w.words)}`;
      if (!waiting.has(k)) waiting.set(k, now);
      else if (now - waiting.get(k) > 35_000)
        await fault('a wait without an end', {
          where: w.where,
          words: `${w.words} (${Math.round((now - waiting.get(k)) / 1000)} s)`,
          same: plain(w.words),
          rects: [w.rect],
        });
    }
    return one;
  }
  async function patience(ms = 38_000) {
    for (const until = Date.now() + ms; Date.now() < until; await wait(1500)) {
      const one = await see();
      if (!one || waiting.size === 0) return;
    }
  }

  /** Whatever hangs for ever, the session ends and says where it stood. */
  let stuck = null;
  const limit = new Promise((_, refuse) => {
    stuck = setTimeout(
      async () => {
        const asked = Promise.resolve(page.evaluate(() => true).catch(() => null));
        const answers = await Promise.race([asked, wait(8000).then(() => false)]);
        let stack = '';
        if (debug) {
          const paused = new Promise((ok) => debug.once('Debugger.paused', (p) => ok(p.callFrames ?? [])));
          await Promise.race([debug.send('Debugger.pause').catch(() => {}), wait(3000)]);
          const frames = await Promise.race([paused, wait(8000).then(() => [])]);
          stack = frames
            .slice(0, 12)
            .map((x) => `${x.functionName || '?'} ${x.url.split('/').pop()}:${x.location.lineNumber + 1}:${x.location.columnNumber}`)
            .join(' < ');
          await Promise.race([debug.send('Debugger.resume').catch(() => {}), wait(1000)]);
        }
        const last = rec.steps.at(-1);
        rec.notes.hung = { answers, stack, step: last?.n, doing: rec.notes.doing ?? null };
        await Promise.race([
          fault('the session never came to its end', {
            words: `the page ${answers ? 'answers' : 'does not answer'}; last step ${last?.act} ${last?.name ?? ''} at ${last?.at} s ${stack}`,
            same: answers ? 'the page answers' : 'the page does not answer',
          }),
          wait(20_000),
        ]);
        refuse(new Error('the session never came to its end'));
      },
      Number(arg('limit', '420')) * 1000,
    );
  });
  limit.catch(() => {});
  const kept = setInterval(() => fs.writeFile(path.join(dir, 'session.json'), JSON.stringify(rec, null, 1), () => {}), 20_000);
  const step = (act, more = {}) => rec.steps.push({ n: rec.steps.length + 1, at: at(), act, path: new URL(page.url()).pathname, ...more });
  const tap = async (h, how = 'once') => {
    if (shape.touch && how === 'once') await page.touchscreen.tap(h.x, h.y);
    else {
      await page.mouse.move(h.x, h.y);
      if (how === 'hold') {
        await page.mouse.down();
        await wait(1900);
        await page.mouse.up();
      } else await page.mouse.click(h.x, h.y, { clickCount: how === 'twice' ? 2 : 1 });
    }
  };
  const led = new Map();
  /** Presses, and waits until something answers. Nobody looks at a page for longer than three seconds before they press again. */
  async function press(h, how) {
    const top = h.inTop ? (await ask(handles))?.top : null;
    const holds = /^(hold|keep holding)\b/i.test(h.name);
    const way = how ?? (holds ? 'hold' : 'once');
    step(way === 'once' ? 'press' : way === 'hold' ? 'hold' : 'press twice', {
      name: scrubText(h.name, hidden),
      place: h.place,
      x: h.x,
      y: h.y,
    });
    if (SENDS.test(h.name) && !h.off) sends.push({ at: Date.now(), name: h.name, review: top ?? '' });
    const before = await ask(signature);
    const says = `${h.name}|${h.place}`;
    const opened = popups;
    const t0 = Date.now();
    await tap(h, way).catch(() => {});
    const again = lastPressed === `${h.name}|${h.place}`;
    lastPressed = `${h.name}|${h.place}`;
    if (
      h.off ||
      again ||
      h.chosen ||
      /^copied|copied$/i.test(h.name) ||
      (/^your account$/i.test(h.name) && /account/.test(page.url())) ||
      h.same ||
      /^(input|select|textarea|slider|combobox|searchbox|textbox)$/.test(h.role) ||
      /^(last|max|\d+%)$|^zoom |chart, .*arrows walk/i.test(h.name) ||
      way === 'twice' ||
      (/watch/.test(h.place) &&
        (await ask(
          (name) => new RegExp(`(^|[ :])${name}([-/ ]|$)`).test(document.querySelector('form.orderForm')?.getAttribute('aria-label') ?? ''),
          h.name.split(' ')[0],
        ))) ||
      !online
    )
      return void (await wait(350));
    const answered = async (ms) => {
      for (const until = Date.now() + ms; Date.now() < until;) {
        await wait(120);
        const now = await ask(signature);
        if (now === null || now !== before || popups !== opened) return true;
      }
      return false;
    };
    if (await answered(3000)) {
      answers.push(Date.now() - t0);
      await wait(250);
      return void led.set(says, await ask(signature));
    }
    // The move whose own page is open leads to itself.
    if (/arrived/i.test(h.name) && /arrived/i.test(h.place)) return;
    // The public account they asked for a moment ago is still being read, and the page says so.
    if (await ask(() => /Reading a public account/.test(document.body.innerText))) return;
    // What this one opens, or the refusal it gives, stands there already.
    if (led.get(says) === before) return;
    if (new URL(page.url()).pathname === `/coin/${h.name.split(' ')[0]}`) return;
    // The coin whose page stands open beside the lists already: a list says its name, the address its letters.
    if (
      /^\/coin\//.test(new URL(page.url()).pathname) &&
      (await ask(
        (name) => [...document.querySelectorAll('.c-head')].some((x) => x.innerText.trim().startsWith(name)),
        h.name.split(/ [−+\d]/)[0],
      ))
    )
      return;
    const refused = await ask(
      ([x, y]) => {
        const near = document.elementFromPoint(x, y)?.closest('form, [role="dialog"]')?.parentElement;
        const no = near?.querySelector('[role="alert"], .ft-said, [aria-invalid="true"]');
        // A press takes the cursor out of a field. Where it stands in one, the app put it there: the form this leads to is open already.
        return Boolean(no?.getClientRects().length) || Boolean(document.activeElement?.matches('input, textarea'));
      },
      [h.x, h.y],
    );
    if (refused) return;
    // Plus and minus change only a figure, and figures don't count above, because a price changes by itself.
    if (/^(raise|lower|more|less|up|down|\+|−)/i.test(h.name)) return;
    const still = (await ask(handles))?.list.find(
      (x) => x.name === h.name && x.place === h.place && Math.abs(x.x - h.x) < 30 && Math.abs(x.y - h.y) < 30,
    );
    if (!still || still.off) return;
    await tap(still, way).catch(() => {});
    if (await answered(3000)) return;
    const heard = await ask(
      ([x, y]) => ({
        now: Math.round(performance.now()),
        path: location.pathname,
        hit: document
          .elementsFromPoint(x, y)
          .slice(0, 6)
          .map((e) => `${e.tagName}.${e.className}`),
        chosen: `${getSelection().type} ${String(getSelection()).slice(0, 80)}`,
        cursor: `${document.activeElement?.tagName}.${document.activeElement?.className}`,
        resting: [...document.querySelectorAll('[inert]')].map((e) => `${e.tagName}.${e.className}`).slice(0, 8),
        sheets: [...document.querySelectorAll('.sh')].map(
          (e) => `${e.className} ${e.dataset.id} ${JSON.stringify(e.getBoundingClientRect())} ${(e.innerText ?? '').slice(0, 30)}`,
        ),
        heard: globalThis.__heard,
      }),
      [h.x, h.y],
    );
    if (heard) fs.writeFileSync(path.join(dir, `heard-${rec.steps.length}.json`), scrubText(JSON.stringify(heard, null, 1), hidden));
    await fault('a press without an answer', {
      where: h.place,
      words: h.name,
      same: plain(h.name).slice(0, 60),
      rects: [[Math.round(h.x - h.w / 2), Math.round(h.y - h.h / 2), h.w, h.h]],
    });
  }

  async function makeAccount(here = false) {
    step('makes an account');
    const go = async () => {
      if (here) await page.getByRole('button', { name: 'Create an account', exact: true }).click();
      else await page.goto(`${ready.customerUrl}/register`, { waitUntil: 'domcontentloaded' });
      const again = page.getByRole('button', { name: 'Another address', exact: true });
      await page.getByLabel('Email', { exact: true }).or(again).first().waitFor();
      if (await again.isVisible()) {
        // Whoever asked for a code right here comes back to it from their mail. A sign-in that was given up is another matter.
        const asked = rec.steps.findLast((x) => x.name === 'Send me a code' || x.enter);
        if (asked?.path !== '/register')
          await fault('an old step stands at the door', {
            words: 'the address for a new account shows the code of a sign-in that was given up',
            same: 'old step',
          });
        await again.click();
        const create = page.getByRole('button', { name: 'Create an account', exact: true });
        await page.getByLabel('Email', { exact: true }).or(create).first().waitFor();
        if (await create.isVisible()) await create.click();
      }
      await page.getByLabel('Email', { exact: true }).fill(who.email);
      await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
      const code = await mailedCode(ready.outboxPath, who.email);
      if (!code) throw new Error('no code was sent');
      await page.getByLabel('The 6 digits', { exact: true }).fill(code);
      await page.getByLabel('Full name, as on your papers', { exact: true }).fill('Restless Trader');
      await see();
      await page.getByLabel('Born: day month year', { exact: true }).fill('14061992');
      await page.getByLabel('Nationality', { exact: true }).selectOption('DE');
      await page.getByLabel('Country you live in', { exact: true }).selectOption('DE');
      const no = page.getByRole('radio', { name: 'No', exact: true });
      await no.check({ timeout: 5000 }).catch(() => page.getByText('No', { exact: true }).first().click());
      await page.getByLabel('Choose a password', { exact: true }).fill(who.password);
      await page.getByRole('button', { name: 'Open my account', exact: true }).click();
      await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
      for (const until = Date.now() + 30_000; Date.now() < until && !owner;) await wait(300);
    };
    try {
      await go();
      rec.notes.account = at();
    } catch (e) {
      await fault('an account could not be made', {
        words: String(e.message).split('\n')[0],
        same: plain(String(e.message).split('\n')[0]).slice(0, 80),
      });
    }
  }

  const find = async (re) => {
    const h = await ask(handles);
    return h?.list.find((x) => re.test(x.name) && !x.off && (!h.top || x.inTop)) ?? null;
  };
  /** A field to type in: on the phone "Worth" is also the name of a button beside it. */
  const findField = async (re) => {
    const h = await ask(handles);
    return h?.list.find((x) => FIELD.test(x.role) && re.test(x.name) && !x.off && (!h.top || x.inTop)) ?? null;
  };
  const NEXT = [
    /^hold to /i,
    /^confirm/i,
    /^(allow|agree)/i,
    /^(open your wallet|choose your wallet)/i,
    /^place (the |this )?order/i,
    /^(review|set it|set this|go on|continue|save(?! it as))\b/i,
  ];
  /** Presses on, from a filled form to its end, the way somebody does who wants it done. */
  /** `sent`: what they wait for may stand on the page before anything went out, so it counts only after the last press. */
  async function finish(done, sent = false) {
    for (let i = 0; i < 9; i++) {
      const h = await ask(handles);
      if (!h) return false;
      const can = h.list.filter((x) => !x.off && !x.out && (!h.top || x.inTop));
      const next = NEXT.map((re) => can.find((x) => re.test(x.name))).find(Boolean);
      if (!next) {
        if (!sent && done.test((await ask(() => document.body.innerText)) ?? '')) return true;
        await wait(1500);
        continue;
      }
      await press(next);
      const goes = /^(hold to|place|confirm)/i.test(next.name);
      if (goes) sent = false;
      await wait(goes ? 1800 : 900);
      if (goes) {
        const why = await ask(
          () =>
            /(?:It|That|Nothing) (?:didn’t|did not|hasn’t|was not|wasn’t) (?:go|gone|sent)[\s\S]{0,260}/.exec(
              document.body.innerText,
            )?.[0] ?? null,
        );
        if (why) {
          (rec.notes.notSent ??= []).push(`${next.name}: ${why.replace(/\s+/g, ' ')}`);
          await page
            .screenshot({ path: path.join(dir, `${String(rec.steps.length).padStart(3, '0')}-not-sent.jpg`), type: 'jpeg', quality: 80 })
            .catch(() => {});
        }
      }
      await see();
    }
    return false;
  }
  const goTo = async (where) => {
    await page.goto(`${ready.customerUrl}${where}`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    await wait(2200);
  };
  const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE'];
  /**
   * Money that goes from one place of theirs to another is there all the time: the sum of everything stays what it was but for the fee, also
   * while it is on its way. The market holds still for it, so nothing else can move that sum.
   */
  const allThere = async (deed) => {
    const [room, words] = shape.touch || more.chance(0.5) ? ['/home', 'Everything you have'] : ['/money', 'All your money'];
    const read = async () => {
      const said = (await ask(...total(words))) ?? '';
      return said === 'hidden' ? null : units(said);
    };
    const cents = (v) => Number(v / 10n ** 16n) / 100;
    const watch = async () => {
      await goTo(room);
      // Their own wallet isn't counted beside a copy, and the page says so: there money that goes to it does leave the sum.
      const apart = () => ask(() => /isn.t counted here|Value of your copy/.test(document.body.innerText));
      let had = null;
      for (let i = 0, same = 0; i < 30 && same < 4; i++, await wait(500)) {
        const now = await read();
        same = now !== null && now === had ? same + 1 : 0;
        had = now;
      }
      const done = await deed();
      if (had === null || !done || (await apart())) return done;
      await goTo(room);
      const seen = [];
      for (const until = Date.now() + 28_000; Date.now() < until; await wait(300)) {
        const now = await read();
        if (now === null) continue;
        if (seen.at(-1)?.now === now) seen.at(-1).to = Date.now();
        else seen.push({ now, from: Date.now(), to: Date.now() });
      }
      // The first withdrawal brings a little of the network's coin along, about three dollars.
      const wrong = seen.filter((x) => (cents(x.now - had) < -2 || cents(x.now - had) > 3.4) && x.to - x.from > 900);
      if (wrong.length && !(await apart()))
        await fault('the sum of everything jumps while money moves', {
          where: room,
          words: `${cents(had)} before, then ${seen.map((x) => `${cents(x.now)} for ${((x.to - x.from) / 1000).toFixed(1)} s`).join(', ')}`,
          same: 'sum jumps',
        });
      else if (seen.length) rec.notes.allThere = seen.map((x) => cents(x.now));
      return done;
    };
    return market ? market.stillFor(watch) : watch();
  };
  /** The straight way through a whole deed, so that nearly every session moves money. */
  const deeds = {
    async trade() {
      const coin = d.pick(COINS);
      const side = d.pick(['Long', 'Short']);
      const amount = d.pick(['25', '50', '80', '120', '300']);
      step('starts a trade', { coin, side, amount });
      await goTo(shape.touch || d.chance(0.3) ? `/coin/${coin}` : `/trade/futures?symbol=${coin}-PERP`);
      // On the phone a visitor is asked for their own trades first, over the buttons of the coin.
      const no = playAddress && shape.touch ? await find(/^dismiss$/i) : null;
      if (no) await press(no, 'once');
      const chosen = (await find(new RegExp(`^${side}\\b`, 'i'))) ?? (await find(new RegExp(`/ ${side}\\b`, 'i')));
      if (chosen) await press(chosen, 'once');
      await wait(400);
      const field = (await findField(/^how much can you lose/i)) ?? (await findField(/^(worth|amount|for how much|size)/i));
      if (field) await type(field, amount, false);
      await see();
      return finish(/\bfilled\b|order is (placed|waiting)|you’re (long|short)|(long|short) is open/i);
    },
    async 'a coin to own'() {
      const coin = d.pick(COINS);
      step('buys a coin to own', { coin });
      await goTo(`/coin/${coin}`);
      const buy = await find(/^buy\b/i);
      if (buy) await press(buy, 'once');
      await wait(400);
      const field = await findField(/^(you pay|amount|worth|how much)/i);
      if (field) await type(field, d.pick(['20', '50', '150', '400']), false);
      await see();
      return finish(/bought|is yours|you have/i);
    },
    async 'some of it closed'() {
      step('closes by saying it');
      await goTo('/home');
      const words = d.pick(['close half of my trades', 'close everything', 'close half', 'close all']);
      const search = await find(/^search or say/i);
      if (search) await press(search, 'once');
      await wait(300);
      await page.keyboard.type(words, { delay: 15 });
      await wait(900);
      sends.push({ at: Date.now(), name: 'Enter in the search', review: '' });
      await page.keyboard.press('Enter');
      await wait(900);
      await see();
      return finish(/closed|nothing to close|no (open )?(trade|position)/i);
    },
    async 'money to the wallet'() {
      const amount = d.pick(['5', '25', '100', '1234.56']);
      step('withdraws', { amount });
      return allThere(async () => {
        await goTo('/money/move?do=withdraw');
        const field = await findField(/^(amount|how much)/i);
        if (field) await type(field, amount, false);
        await see();
        return finish(/arrive|on its way|left trading/i);
      });
    },
    async 'an order that waits'() {
      const coin = d.pick(COINS);
      step('places an order that waits', { coin });
      await goTo(shape.touch ? `/coin/${coin}` : `/trade/futures?symbol=${coin}-PERP`);
      if (shape.touch) {
        const no = playAddress ? await find(/^dismiss$/i) : null;
        if (no) await press(no, 'once');
        const long = await find(/^long\b/i);
        if (long) await press(long, 'once');
        await wait(900);
        const more = (await find(/^at a price$/i)) ? null : await find(/^.?\s*details$/i);
        if (more) await press(more, 'once');
        await wait(500);
      }
      // The first time the form asks for the loss: some turn to what it is worth.
      const worth = shape.touch && d.chance(0.5) ? await find(/^worth$/i) : null;
      if (worth && !FIELD.test(worth.role)) await press(worth, 'once');
      const limit = await find(/^(limit|at a price)$/i);
      if (limit) await press(limit, 'once');
      const price = await findField(/^((limit )?price|at)\b(?! a price| grouping)/i);
      const near = { BTC: '57000', ETH: '2850', SOL: '142', XRP: '1.99', DOGE: '0.19' }[coin];
      const away = shape.touch && d.chance(0.5) ? await find(/^[−-][235]%$/) : null;
      if (away) await press(away, 'once');
      else if (price) await type(price, near, false);
      const size = await findField(/^(size|how much can you lose|amount|worth)\b(?! to keep)/i);
      if (size) await type(size, '60', false);
      await wait(900);
      // They gave no stop: the one that stands there is the app's own, and it may not be in their way.
      const blocked = await ask(
        () => /[^.\n]*\b(stop|auto-(?:sell|close)) has to be (?:below|above)[^\n]*/i.exec(document.body.innerText)?.[0] ?? null,
      );
      if (blocked) await fault('the app blocks the order with its own stop', { words: blocked, same: 'own stop' });
      await see();
      const done = await finish(/order is (placed|waiting)|open orders\s*[1-9]|waits/i, true);
      if (d.chance(0.5)) {
        const cancel = await find(/^cancel/i);
        if (cancel) await press(cancel);
      }
      return done;
    },
  };
  async function deed(
    which = d.by([
      ['trade', 5],
      ['a coin to own', 2],
      ['some of it closed', 2.5],
      ['money to the wallet', 1.5],
      ['an order that waits', 2],
    ]),
  ) {
    which = arg('deed') ?? which;
    const done = await deeds[which]();
    rec.notes.deeds = [...(rec.notes.deeds ?? []), `${which}${done ? '' : ' (not finished)'}`];
  }
  const trade = () => deed('trade');

  const counts = new Map();
  const keyOf = (h) => `${h.place}|${plain(h.name)}|${h.role}`;
  async function choose() {
    const h = await ask(handles);
    if (!h) return null;
    const open = h.list.filter((x) => !x.off && !x.out && !NEVER.test(x.name) && (!h.top || x.inTop || d.chance(0.12)));
    if (!open.length) return { h, one: null };
    const one = d.by(
      open.map((x) => {
        const seen = counts.get(keyOf(x)) ?? 0;
        let w = 1 / (1 + seen) ** 1.6;
        if (FORWARD.test(x.name)) w *= 2.2;
        if (owner && MONEY.test(x.name)) w *= 2.2;
        if (/^sign out/i.test(x.name)) w *= 0.08;
        if (x.type === 'password' || x.type === 'file') w *= 0.1;
        if (x.chosen || x.same) w *= 0.3;
        return [x, w];
      }),
    );
    counts.set(keyOf(one), (counts.get(keyOf(one)) ?? 0) + 1);
    return { h, one };
  }
  const type = async (h, text, enter) => {
    step('type', { name: scrubText(h.name, hidden), text, enter });
    await tap(h).catch(() => {});
    await wait(120);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    if (text) await page.keyboard.type(text, { delay: 12 });
    else await page.keyboard.press('Backspace');
    if (enter) {
      sends.push({ at: Date.now(), name: 'Enter', review: '' });
      await page.keyboard.press('Enter');
    }
    await wait(300);
  };

  let trades = 0;
  async function act() {
    if ((owner || playAddress) && trades < 5 && d.chance(trades === 0 ? 0.2 : playing ? 0.14 : 0.08)) {
      trades += 1;
      return trades === 1 ? trade() : deed();
    }
    const what = d.by([
      ['press', 56],
      ['type', 12],
      ['scroll', 7],
      ['drag', 5],
      ['key', 5],
      ['back', 3],
      ['reload', 2.5],
      ['offline', 2],
      ['size', 2.5],
      ['search', 4],
      ['twice', 2],
      ['room', 3.5],
      ['patience', 1.5],
    ]);
    if (what === 'press' || what === 'twice') {
      const c = await choose();
      if (!c?.one) {
        step('key', { key: 'Escape', why: 'nothing to press' });
        await page.keyboard.press('Escape');
        if (c && c.h.list.length === 0) await wait(2500);
        if (c && c.h.list.length === 0 && (await ask(handles))?.list.length === 0)
          await fault('nothing can be pressed', { where: new URL(page.url()).pathname, words: c.h.top ?? '' });
        return;
      }
      const x = c.one;
      if (/^(input|textarea)$/.test(x.role) && !/checkbox|radio|range|button|submit/.test(x.type))
        return type(x, x.numeric ? d.pick(AMOUNTS) : d.pick(PHRASES), d.chance(0.25));
      if (x.role === 'select') {
        step('choose', { name: x.name });
        await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.closest('select')?.focus(), [x.x, x.y]).catch(() => {});
        await page.keyboard.press('ArrowDown');
        return void (await wait(300));
      }
      return press(x, what === 'twice' ? 'twice' : undefined);
    }
    if (what === 'type') {
      const h = await ask(handles);
      const fields =
        h?.list.filter(
          (x) =>
            /^(input|textarea)$/.test(x.role) &&
            !/checkbox|radio|range|button|submit|file|password/.test(x.type) &&
            !x.off &&
            (!h.top || x.inTop),
        ) ?? [];
      if (!fields.length) return act();
      const f = d.pick(fields);
      return type(f, f.numeric ? d.pick(AMOUNTS) : d.pick(PHRASES), d.chance(0.3));
    }
    if (what === 'scroll') {
      const [x, y] = [d.up(shape.width), 60 + d.up(shape.height - 120)];
      const by = d.pick([300, 700, 1500, -400, -1500]);
      step('scroll', { x, y, by });
      if (shape.touch)
        await page
          .evaluate(
            ([a, b, c]) => {
              let e = document.elementFromPoint(a, b);
              while (e && !(e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement;
              (e ?? window).scrollBy(0, c);
            },
            [x, y, by],
          )
          .catch(() => {});
      else {
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, by);
      }
      return void (await wait(350));
    }
    if (what === 'drag') {
      const h = await ask(handles);
      const grips = h?.list.filter((x) => x.drag && !x.off) ?? [];
      const area = h?.canvases.length ? d.pick(h.canvases) : null;
      if (!grips.length && !area) return act();
      const g =
        grips.length && (d.chance(0.6) || !area)
          ? d.pick(grips)
          : { x: area.x + d.up(area.w), y: area.y + d.up(area.h), name: 'the chart' };
      const to = [g.x + d.up(400) - 200, g.y + d.up(240) - 120];
      step('drag', { name: g.name, x: g.x, y: g.y, to });
      await page.mouse.move(g.x, g.y);
      await page.mouse.down();
      await page.mouse.move((g.x + to[0]) / 2, (g.y + to[1]) / 2, { steps: 4 });
      await page.mouse.move(to[0], to[1], { steps: 4 });
      await page.mouse.up();
      return void (await wait(400));
    }
    if (what === 'key') {
      const key = d.pick([
        'Escape',
        'Escape',
        'Tab',
        'Tab',
        'Enter',
        'ArrowDown',
        'ArrowUp',
        'ArrowLeft',
        'b',
        's',
        '/',
        '?',
        '1',
        'Space',
      ]);
      step('key', { key });
      if (key === 'Enter' || key === 'Space') sends.push({ at: Date.now(), name: key, review: '' });
      await page.keyboard.press(key);
      return void (await wait(350));
    }
    if (what === 'back') {
      const on = d.chance(0.25);
      step(on ? 'forward' : 'back');
      const was = page.url();
      await (on ? page.goForward({ waitUntil: 'commit', timeout: 10_000 }) : page.goBack({ waitUntil: 'commit', timeout: 10_000 })).catch(
        () => {},
      );
      if (!page.url().startsWith(ready.customerUrl)) await page.goto(was, { waitUntil: 'domcontentloaded' }).catch(() => {});
      return void (await wait(700));
    }
    if (what === 'reload') {
      step('reload');
      quiet = Date.now() + 2500;
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      return void (await wait(1500));
    }
    if (what === 'offline') {
      const ms = 1500 + d.up(5000);
      step('offline', { ms });
      online = false;
      await ctx.setOffline(true);
      const c = await choose();
      if (c?.one && !/^(input|textarea|select)$/.test(c.one.role)) await press(c.one).catch(() => {});
      await wait(ms);
      await ctx.setOffline(false);
      quiet = Date.now() + 15_000;
      online = true;
      step('online');
      return void (await wait(2500));
    }
    if (what === 'size') {
      if (shape.touch) {
        const v = page.viewportSize();
        step('turn the phone');
        await page.setViewportSize({ width: v.height, height: v.width });
        await wait(700);
        await see();
        await page.setViewportSize(v);
      } else {
        const one = d.pick(WINDOWS);
        const [width, height] = free ? anySize() : one;
        step('window', { width, height });
        await page.setViewportSize({ width, height });
      }
      return void (await wait(800));
    }
    if (what === 'search') {
      const text = d.pick(PHRASES);
      if (shape.touch) return act();
      step('search', { text });
      await page.keyboard.press('Control+k');
      await wait(350);
      await page.keyboard.type(text, { delay: 15 });
      await wait(700);
      await see();
      if (d.chance(0.6)) {
        sends.push({ at: Date.now(), name: 'Enter in the search', review: '' });
        await page.keyboard.press('Enter');
      }
      return void (await wait(600));
    }
    if (what === 'room') {
      const to = d.pick(ROOMS);
      step('address', { to });
      await page.goto(`${ready.customerUrl}${to}`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      return void (await wait(1200));
    }
    step('patience');
    await patience(20_000);
  }

  /** From wherever they are, somebody has to find the way to Home by what stands on the page. */
  async function wayHome() {
    const trail = [];
    for (let i = 0; i < 9; i++) {
      const h = await ask(handles);
      if (!h) return;
      if (/^\/(home)?$/.test(new URL(page.url()).pathname) && h.dialogs === 0) return;
      const home = h.list.filter((x) => !x.off && (!h.top || x.inTop)).find((x) => /^(← ?)?(home|back to home|intafaced)\b/i.test(x.name));
      const out = h.list
        .filter((x) => !x.off && (!h.top || x.inTop))
        .find(
          (x) =>
            /^(← ?)?(close|done|back|cancel|clear|not now|later|×|✕)\b/i.test(x.name) &&
            !/position|trade|all|half|sells|buys/i.test(x.name),
        );
      const next = home ?? out;
      if (next) {
        trail.push(next.name);
        await tap(next).catch(() => {});
      } else {
        // The way back can stand further up.
        await page
          .evaluate(() => {
            for (const e of [document.scrollingElement, ...document.querySelectorAll('*')]) if (e && e.scrollTop > 0) e.scrollTop = 0;
          })
          .catch(() => {});
        // A phone has no Escape: there somebody taps beside what lies on top.
        if (shape.touch && i % 2) {
          trail.push('beside it');
          await page.touchscreen.tap(Math.round(page.viewportSize().width / 2), 24).catch(() => {});
        } else {
          trail.push('Escape');
          await page.keyboard.press('Escape');
        }
      }
      await wait(900);
    }
    await fault('no way back to Home', {
      where: new URL(page.url()).pathname,
      words: `tried ${trail.join(', ')}`,
      same: new URL(page.url()).pathname,
    });
  }

  const whole = async () => {
    await page.goto(`${ready.customerUrl}/`, { waitUntil: 'domcontentloaded', timeout: 40_000 });
    await wait(1200);
    await see();
    if (kind === 'makes an account') await makeAccount();
    let made = kind === 'makes an account';
    if (playing) {
      for (let i = 0; i < 40 && !(playAddress = (await readPlay(page)).address?.toLowerCase() ?? null); i++) await wait(500);
      if (!playAddress) await fault('a visitor gets no account to play with', { words: 'after 20 seconds', same: 'no play' });
    }
    const makeAt = /^(only looks|plays here)$/.test(kind) ? Infinity : kind === 'plays, then signs in' ? 22 + d.up(16) : 8 + d.up(10);
    if (kind === 'borrows first') {
      const borrow = page.getByRole('button', { name: /Borrow a public account/ }).first();
      // The offer comes once an account was found for it.
      await borrow.waitFor({ timeout: 25_000 }).catch(() => {});
      if (await borrow.isVisible().catch(() => false)) {
        step('borrows a public account');
        await borrow.click().catch(() => {});
        await wait(4000);
        await see();
      }
    }
    const tour = plant ? (PLANTS[plant].tour ?? null) : null;
    if (tour)
      await tour({
        page,
        ready,
        press,
        ask,
        handles,
        see,
        wait,
        patience,
        type,
        sends,
        step,
        trade,
        act,
        makeAccount,
        deed,
        find,
        finish,
        fault,
        owner: () => owner,
        rec,
        ctx,
        market,
        seed,
        dir,
        shot: (name) => page.screenshot({ path: path.join(dir, `${name}.jpg`), type: 'jpeg', quality: 80 }),
      });
    else
      for (let i = 0; i < most && Date.now() - began < 260_000; i++) {
        if (!made && i >= makeAt) {
          made = true;
          const look = { page, ready, rec, fault, wait, ask, sends, dir };
          const before = playAddress ? await checkPlay({ ...look, quiet: true }) : null;
          await makeAccount();
          sends.length = 0;
          if (playAddress) await ownComes({ ...look, owner, before });
        }
        await act();
        const one = await see();
        if (one && waiting.size && d.chance(0.12)) await patience();
      }
    if (!tour || PLANTS[plant].ends) {
      rec.notes.doing = 'the way home';
      if (!online) await ctx.setOffline(false);
      online = true;
      await wayHome();
      await patience();
      const sums = () =>
        accountOf({
          page,
          ready,
          state,
          out,
          owner,
          fault,
          wait,
          ask,
          sends,
          rec,
          phone: Boolean(shape.touch),
          look: see,
          ctx,
          secondWindow,
        });
      if (owner) await (market ? market.stillFor(sums) : sums());
      else if (playAddress) {
        const all = () => checkPlay({ page, ready, rec, fault, wait, ask, sends, dir });
        await (market ? market.stillFor(all) : all());
      }
    }
    rec.notes.doing = undefined;
  };
  try {
    await Promise.race([whole(), limit]);
  } catch (e) {
    rec.notes.broke = scrubText(String(e?.stack ?? e), hidden).slice(0, 600);
  }
  beating = false;
  clearTimeout(stuck);
  clearInterval(kept);
  rec.seconds = at();
  rec.notes.refusals = refusals;
  rec.notes.sends = sends.map((s) => ({ name: s.name, at: Math.round((s.at - began) / 1000) }));
  rec.notes.submits = submits.length;
  answers.sort((a, b) => a - b);
  rec.notes.answer = answers.length ? { half: answers[Math.floor(answers.length / 2)], slowest: answers.at(-1), of: answers.length } : null;
  await picture('last').catch(() => {});
  await Promise.race([ctx.close().catch(() => {}), wait(8000)]);
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify(rec, null, 1));
  return rec;
}

async function main() {
  const out = path.resolve(arg('out', 'restless-out'));
  const from = Number(arg('from', '1'));
  const count = Number(arg('count', '10'));
  const atOnce = Number(arg('at-once', '3'));
  const engine = arg('engine', 'chromium');
  const minutes = Number(arg('minutes', '100'));
  const plants = (arg('plants') || arg('plant') || '').split(',').filter(Boolean);
  for (const one of plants) if (!PLANTS[one]) throw new Error(`no such plant: ${one}. There are ${Object.keys(PLANTS).join(', ')}`);
  const state = process.env.LOCAL_STACK_STATE;
  const ready = JSON.parse(fs.readFileSync(path.join(state, 'win-stack-ready.json'), 'utf8'));
  fs.mkdirSync(out, { recursive: true });
  const pw = playwright();
  const launch = () =>
    engine === 'webkit'
      ? pw.webkit.launch({ headless: true })
      : pw.chromium.launch({ headless: true, channel: engine, ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--mute-audio'] });
  // The days of the lesser coins come one by one in the first minute of a new stack. A tester meets a stack that has them.
  for (let had = -1, i = 0; i < 40; i++) {
    const got = await fetch(`${ready.customerUrl}/api/trade/trpc/facts.marketDays?input=%7B%7D`)
      .then((r) => r.json())
      .catch(() => null);
    const now = Object.values(got?.result?.data?.markets ?? {}).filter((m) => (m?.close?.length ?? 0) >= 30).length;
    if (now >= 30 || (now > 6 && now === had)) break;
    had = now;
    await wait(3000);
  }
  let browser = await launch();
  // The test chain falls behind the real time, and money that arrived would be dated before it left.
  const clock = async () => {
    if (!ready.chainRpcUrl) return;
    const call = (method, params) =>
      fetch(ready.chainRpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(8000),
      })
        .then((x) => x.json())
        .catch((e) => ({ error: { message: String(e) } }));
    const said = await call('evm_setTime', [Math.floor(Date.now() / 1000)]);
    if (said.error) console.log(`[restless] the chain's clock: ${said.error.message}`);
  };
  await clock();
  const ticking = setInterval(() => void clock(), 30_000);
  const market = arg('lively') ? livelyMarket(ready, dice(from)) : null;
  const others = new Map();
  const until = Date.now() + minutes * 60_000;
  // The same numbers once more: --only 12,40,77
  const only = (arg('only') ?? '').split(',').filter(Boolean).map(Number);
  const todo = only.length
    ? only.map((seed) => ({ plant: null, seed }))
    : (plants.length ? plants : [null]).flatMap((plant, k) =>
        Array.from({ length: count }, (_, i) => ({ plant, seed: from + i + k * 100 })),
      );
  const done = [];
  const worker = async () => {
    for (let next = todo.shift(); next && Date.now() < until; next = todo.shift()) {
      const { seed, plant } = next;
      if (!browser.isConnected()) browser = await launch();
      const rec = await play(browser, seed, {
        ready,
        state,
        out,
        shape: arg('shape') ?? undefined,
        kind: arg('kind') ?? undefined,
        steps: Number(arg('steps', '60')),
        plant,
        others,
        engine,
        market,
        watched: (arg('watched') ?? '').split(',').includes(String(seed)),
      }).catch((e) => ({
        seed,
        faults: [],
        notes: { broke: String(e?.stack ?? e).slice(0, 600) },
        steps: [],
        seconds: 0,
        plant,
        shape: '',
        kind: '',
      }));
      done.push(rec);
      console.log(
        `[restless] ${seed} ${rec.shape} ${engine} ${rec.kind}: ${rec.steps.length} steps in ${rec.seconds} s, ${rec.faults.length} fault(s)${rec.notes.broke ? ' BROKE' : ''}${rec.faults.length ? `: ${[...new Set(rec.faults.map((f) => f.what))].join(', ')}` : ''}`,
      );
    }
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  clearInterval(ticking);
  await market?.stop();
  if (market) console.log(`[restless] the market: ${JSON.stringify(market.did)}`);
  await Promise.race([browser.close().catch(() => {}), wait(8000)]);
  fs.writeFileSync(path.join(out, `sessions-${engine}-${process.platform}-${from}.json`), JSON.stringify(done));
  console.log(`[restless] ${done.length} of ${count} session(s), ${done.filter((r) => r.faults.length).length} with a fault`);
}
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1])))
  main().then(
    () => process.exit(0),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
