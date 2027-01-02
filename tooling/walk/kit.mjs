// What a walk's steps may use on GitHub's machine, under the names our beta's testers have.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { everyday } from './steps.mjs';

export const ZONE = 'local-test.invalid';
export const HOST = `app.${ZONE}`;
/** The name a page beside the app has here. */
/** Where the pretend web shop stands. */
export const WEB_SHOP = 'http://127.0.0.1:8099';
/** The pretend Telegram (telegram.mjs). `/practice_bot` there is this person's chat with our bot. */
export const TELEGRAM = 'http://127.0.0.1:8098';
export const nameHere = (text) => text.replaceAll('beta.intafaced.com', HOST).replaceAll('.intafaced.com', `.${ZONE}`);
export const PUBLIC = `https://${HOST}`;
/** Who passed the login in front of the beta, as this machine's own front door is told it (machine.mjs). It means nothing anywhere else. */
export const PASSED_COOKIE = 'walk-passed';
export const LONG = 60_000;
export const SIZES = {
  laptop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
};
const noop = () => {};
export const fail = (why) => {
  throw new Error(why);
};
export { wait };
/** What a stuck browser never answers ends here, and with it the wait. */
export const within = (ms, doing, what) => {
  let timer;
  const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error(what)), ms)));
  return Promise.race([doing, late]).finally(() => clearTimeout(timer));
};
/** Filled by machine.mjs before the first step. */
export const here = {
  open: null,
  sha: null,
  state: null,
  exchange: null,
  door: null,
  cert: null,
  spki: null,
  out: null,
  rooms: {},
  people: null,
};
/** What went wrong in something a step left running beside it. The step it happened in fails with it (machine.mjs). */
export const wrong = [];
/**
 * Asks the app what a page was about to ask, with the page's own headers and cookies. Only the browser knows our names here, so Playwright's
 * `route.fetch()` finds nobody: this goes to the door itself, which shows the certificate the browser knows it by.
 */
export async function askedFor(request) {
  const url = new URL(request.url());
  const cookies = await request.frame().page().context().cookies(url.href);
  const headers = { ...request.headers(), host: url.host, 'accept-encoding': 'identity' };
  if (cookies.length) headers.cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  const [host, port] = here.door.split(':');
  const at = { host, port, servername: url.hostname, ca: here.cert, path: url.pathname + url.search, method: request.method(), headers };
  return new Promise((ok, no) => {
    const asks = https.request({ ...at, timeout: 30_000 }, async (from) => {
      try {
        const body = Buffer.concat(await from.toArray());
        const said = Object.entries(from.headers).filter(
          ([name]) => !/^(connection|content-length|keep-alive|transfer-encoding)$/.test(name),
        );
        ok({
          status: from.statusCode,
          headers: Object.fromEntries(said.map(([name, value]) => [name, [].concat(value).join('\n')])),
          body,
        });
      } catch (e) {
        no(e);
      }
    });
    asks.on('timeout', () => asks.destroy(new Error('the app gave no answer in 30 s'))).on('error', no);
    asks.end(request.postDataBuffer() ?? undefined);
  });
}
/** Waits until a room that only the app's front door asks (`beta-rooms-list.mjs`) answers, and stops with its own log when it doesn't. */
export const room = async (name) => {
  const page = here.rooms[name] ?? fail(`no room is called ${name} here; there are ${Object.keys(here.rooms).join(', ')}`);
  const stands = await page();
  return stands.port ?? fail(stands.why);
};

let shopping = null;
/**
 * A real WordPress with WooCommerce and our plugin beside the app, with three things to buy for dollars. Its owner signs in at `/wp-admin` with
 * `owner` and `password`. The plugin still has to be connected, as a seller does it. Takes about half a minute, and ends with the machine.
 * `browser` is for the shop and whoever buys there: the walk's own draws only the pages it opened itself.
 */
export const webShop = () =>
  (shopping ??= (async () => {
    // Ubuntu lets its MySQL write only into the machine's own folder.
    execFileSync('sudo', ['sh', '-c', 'apparmor_parser -R /etc/apparmor.d/usr.sbin.mysqld || true'], { stdio: 'ignore' });
    const shop = await import(path.resolve('services/svc-get-paid/woocommerce/test/shop.mjs'));
    const stands = await shop.startShop({ port: Number(new URL(WEB_SHOP).port), app: { host: HOST, door: here.door } });
    for (const [name, price] of [
      ['Coffee beans, 250 g', '19.90'],
      ['Ceramic cup', '24.00'],
      ['Gift card', '50.00'],
    ])
      await shop.addProduct(stands, { name, price });
    const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
    const browser = await chromium.launch({
      args: [
        `--host-resolver-rules=MAP *.${ZONE}:443 ${here.door}`,
        `--ignore-certificate-errors-spki-list=${here.spki}`,
        '--font-render-hinting=none',
      ],
    });
    const { walk } = await import(path.resolve('services/svc-get-paid/woocommerce/test/walk.mjs'));
    const stand = { url: stands.url, browser, password: 'test-only-password', order: (id) => shop.readOrder(stands, id), log: stands.log };
    return { ...stand, walk: (person) => walk({ ...person, shop: stand, out: here.out }) };
  })());

const LEFT_OUT = '(left out)';
const HEADERS = String.raw`(?:proxy-)?authorization|(?:set-)?cookie|x-[\w-]*(?:key|token|secret|auth|session)[\w-]*`;
const GAP = String.raw`(?:\s|\\+[nrt])*`;
/** Up to the end of the line, also where the whole text was put into JSON and its line ends are written out. */
const HEADER = new RegExp(String.raw`\b(${HEADERS})(\\*"?\s*[:=]\s*)(?!\s|\[?${GAP}\\*["'])(?:(?!\\+[nr"])[^\n\r"])+`, 'gi');
/** The same headers as data, up to where the value opens: `"cookie":"`, `"set-cookie":["`, `["cookie","`, and `{"name":"…","value":"` of any cookie or header. */
const AS_DATA = new RegExp(
  [
    String.raw`(?:\b(?:${HEADERS})\\*["']?${GAP}[:=]${GAP}(?<list>\[${GAP})?`,
    String.raw`(?<=["'])(?:${HEADERS})\\*["']${GAP},${GAP}`,
    String.raw`\bname\\*["']?${GAP}:${GAP}\\*["'](?<name>[^\s"'\\]*)\\*["']${GAP},${GAP}\\*["']?value\\*["']?${GAP}:${GAP})(?<open>\\*["'])`,
  ].join('|'),
  'gi',
);
/** A pair whose value stays: a plain header, or a sum, a word, a sentence or an address under a name that promises no secret. */
const PLAIN_HEADER = /^(?::\w+|accept[\w-]*|content-[\w-]+|cache-control|date|etag|host|origin|sec-[\w-]+|server|user-agent|vary)$/i;
const SECRET_NAME = /cookie|auth|token|secret|sess|csrf|passw|jwt|api[_-]?key|\bsid\b/i;
const PLAIN = /^(?:[-+]?\$?[\d.,]+%?|[a-z]{1,12}|0x[\da-f]{40}|[^=;]*\s[^=;]*)$/i;
/** After such a value the pair ends or goes on with something that no cookie has. Where that was cut off, nobody can tell. */
const NO_COOKIE = new RegExp(
  String.raw`\\*["']${GAP}(?:\}|,${GAP}\\*["']?(?!(?:domain|path|expires|httpOnly|secure|sameSite)\b)\w+\\*["']?${GAP}:)`,
  'iy',
);
const NEXT = new RegExp(String.raw`\\*["']${GAP},${GAP}(\\*["'])`, 'y');
const sticky = (pattern, text, at) => ((pattern.lastIndex = at), pattern.exec(text));
/** Where a value that was opened by `open` ends. A quote inside it has more backslashes; one with fewer closes what is around it, so the value was cut off. */
function closes(text, from, open) {
  const deep = open.length - 1;
  for (const { 0: found, 1: slashes, index } of text.slice(from).matchAll(new RegExp(`(\\\\*)${open.at(-1)}|\\n`, 'g'))) {
    if (found === '\n' || slashes.length < deep) return { end: from + index, whole: false };
    if ((slashes.length - deep) % (2 * deep + 2) === 0) return { end: from + index + slashes.length - deep, whole: true };
  }
  return { end: text.length, whole: false };
}
function withoutData(text) {
  let [out, done] = ['', 0];
  for (let m; (m = sticky(AS_DATA, text, AS_DATA.lastIndex));) {
    const from = AS_DATA.lastIndex;
    const { list, name, open } = m.groups;
    let { end, whole } = closes(text, from, open);
    for (let next; list && whole && (next = sticky(NEXT, text, end));) ({ end, whole } = closes(text, NEXT.lastIndex, next[1]));
    const plain =
      name !== undefined &&
      whole &&
      !SECRET_NAME.test(name) &&
      sticky(NO_COOKIE, text, end) &&
      (PLAIN_HEADER.test(name) || PLAIN.test(text.slice(from, end)));
    if (end === from || plain) continue;
    out += text.slice(done, from) + LEFT_OUT;
    done = AS_DATA.lastIndex = end;
  }
  return out + text.slice(done);
}
const NAMED = /((?:access|refresh|session|id|csrf|api|auth)[_-]?(?:token|key)|password|secret)(\\*"\s*:\s*\\*")[^"\\]+/gi;
const BEARER = /\bbearer\s+(?=[\w.~+/=-]*[\d._=-])[\w.~+/=-]{4,}/gi;
const SIGNED = /\beyJ[\w-]*(?:\.[\w-]*){0,2}/g;
/** What a walk says is public, and the message of a request that failed holds its headers. A token is left out, also one that was cut off. */
export const unspoken = (text) =>
  withoutData(String(text))
    .replace(HEADER, `$1$2${LEFT_OUT}`)
    .replace(NAMED, `$1$2${LEFT_OUT}`)
    .replace(BEARER, `Bearer ${LEFT_OUT}`)
    .replace(SIGNED, LEFT_OUT);
/** What one step prints, and all of it so far. */
export const teller = (wallets = new Set()) => {
  let all = '';
  return {
    print: (...said) => void (all += unspoken(`${said.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)),
    said: () => {
      // The same tester can appear in full or abbreviated on the three layouts.
      const written = new Set(wallets);
      for (const address of wallets)
        for (const [left, right] of [
          [6, 4],
          [8, 6],
          [10, 6],
        ])
          written.add(address.slice(0, left) + '…' + address.slice(-right));
      return all.replace(/0x(?:[0-9a-f]{40}|[0-9a-f]{4,8}…[0-9a-f]{4,6})/gi, (address) =>
        written.has(address.toLowerCase()) ? '[tester]' : address,
      );
    },
  };
};
/** The real MetaMask in a browser of its own (metamask.mjs). */
export const metamask = async () => (await import('./metamask.mjs')).metamask();
/** A partner behind the bank that takes a guest's dollars directly (straight.mjs). */
export const straight = async () => (await import('./straight.mjs')).straight();
/** One part of the trader's day (day.mjs), for somebody who walks it by hand. */
export const day = async (...asked) => (await import('./day.mjs')).day(...asked);
/** The same day with a lost answer, an assistant that is sent away and a fresh device (interrupted.mjs). */
export const interrupted = async (asked) => (await import('./interrupted.mjs')).interrupted(asked);
export const why = (e) =>
  unspoken(e?.message ?? e)
    .split('\n')[0]
    .replace(/\s+/g, ' ')
    .slice(0, 220);
export const shortSha = (sha) => String(sha ?? 'unknown').slice(0, 7);
export const readStatus = () => ({ state: 'up', sha: here.sha });
export const settledStatus = async () => readStatus();
export const vis = (l) => l.isVisible().catch(() => false);
export const btn = (s, name, exact = true) => s.getByRole('button', { name, exact });
export const field = (s, name) => s.getByLabel(name, { exact: true });
export const shows = (l, timeout) =>
  l.waitFor({ timeout }).then(
    () => true,
    () => false,
  );
export const squash = async (l) => ((await l.count()) ? (await l.allInnerTexts()).join(' ') : '').replace(/\s+/g, ' ').trim();
export const units = (x) => {
  const m = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,18}))?$/.exec(String(x ?? '').trim());
  return m ? BigInt(m[1].replace(/,/g, '')) * 10n ** 18n + BigInt((m[2] ?? '').padEnd(18, '0')) : null;
};
/** What a person could press or fill right now, by name, and only what lies on top. Bare numbers, such as the rows of an order book, are left out. */
export const pressable = (page) =>
  page.evaluate(() => {
    const seen = (e) => e.checkVisibility() && !e.closest('[inert],[data-shut]');
    const top = [...document.querySelectorAll('[role=dialog], dialog[open]')].filter(seen).at(-1) ?? document.body;
    const name = (e) => (e.ariaLabel || e.labels?.[0]?.innerText || e.innerText || e.placeholder || '').replace(/\s+/g, ' ').trim();
    const kind = (e) => e.role ?? (e.matches('a') ? 'link' : e.matches('input, textarea') ? 'textbox' : 'button');
    const all = [...top.querySelectorAll('button, a[href], input, textarea, select, [role=button], [role=tab], [role=option]')].filter(
      seen,
    );
    const said = all.flatMap((e) =>
      /[a-z]/i.test(name(e)) ? [`${kind(e)} "${name(e).slice(0, 40)}"${e.disabled || e.ariaDisabled === 'true' ? ' (off)' : ''}`] : [],
    );
    return [...new Set(said)].join(', ').slice(0, 1800);
  });
/** Everything the page asked for has come and nothing has been asked for 300 ms, its letters are there, and what comes up on it stands. A loop that never ends doesn't count. */
const asking = new WeakMap();
export function hearsAsking(page) {
  const open = new Set();
  const now = { open, since: performance.now() };
  asking.set(page, now);
  page.on('request', (r) => (open.add(r), (now.since = performance.now())));
  for (const over of ['requestfinished', 'requestfailed']) page.on(over, (r) => (open.delete(r), (now.since = performance.now())));
}
export async function settlePage(page, most = 10_000) {
  const now = asking.get(page);
  if (!now) return void (await page.waitForLoadState('networkidle', { timeout: most }).catch(noop));
  const comes = () =>
    document.fonts.status !== 'loaded' ||
    document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity);
  for (const end = performance.now() + most; performance.now() < end; await wait(100))
    if (!now.open.size && performance.now() - now.since > 300 && !(await within(most, page.evaluate(comes), 'late').catch(() => true)))
      return;
}
/**
 * The same for a page that stood still. While it did nothing was asked, which is no quiet: what got too old meanwhile is read again only now, and
 * until it has come a button such as Review is off and swallows the press (#23410). A new timer comes after all that are overdue.
 */
export async function caughtUp(page, most) {
  await within(
    most,
    page.evaluate(() => new Promise((done) => setTimeout(done))),
    'late',
  ).catch(noop);
  const now = asking.get(page);
  if (now) now.since = performance.now();
  await settlePage(page, most);
}

let venue = null;
async function atExchange(route, owner) {
  const ask = async (at, body) => {
    const r = await fetch(here.exchange + at, {
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(LONG),
    });
    if (!r.ok) fail(`exchange ${at} HTTP ${r.status}`);
    return r.json();
  };
  venue ??= (await ask('/venue')).venue?.id ?? fail('no venue');
  return (await ask(route, { account: { venueId: venue, owner: String(owner).toLowerCase(), subAccount: null } })).value;
}
export async function venueBook(owner) {
  const [orders, positions] = await Promise.all([atExchange('/open-orders', owner), atExchange('/positions', owner)]);
  const known = (x) => typeof x?.symbol === 'string' && units(x.size ?? x.remaining) !== null;
  if (![orders, positions].every((all) => Array.isArray(all) && all.every(known))) fail('unknown shape for orders or positions');
  return { orders, positions };
}
export async function venueMoney(owner) {
  const all = await atExchange('/balances', owner);
  const held = Array.isArray(all) ? all.filter((b) => /^USDC(?:-PERP)?$/.test(b?.asset)).map((b) => units(b.free)) : [null];
  if (held.includes(null)) fail('unknown shape for balances');
  return held.reduce((a, b) => a + b, 0n);
}
/** Moves one price of a walk with --own-prices. The exchange fills what it reaches, and the page has it a moment later. */
export async function price(coin, to) {
  const r = await fetch(`${here.exchange}/test/set-mark`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol: `${coin}-PERP`, price: String(to) }),
  });
  if (!r.ok) fail(`the price of ${coin} can't be moved to ${to}: only a walk with --own-prices has prices of its own`);
  await wait(3000);
}
/** Leaves this many dollars at each price of one book in a walk with --own-prices: after `kit.depth('SOL', 50)` a large order fills only in part. */
export async function depth(coin, dollars) {
  const r = await fetch(`${here.exchange}/test/set-depth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol: `${coin}-PERP`, dollars: String(dollars) }),
  });
  if (!r.ok) fail(`the book of ${coin} can't hold ${dollars} at each price: only a walk with --own-prices has a book of its own`);
  await wait(3000);
}
/** Moves what a long pays an hour in a walk with --own-prices: `kit.funding('ETH', '0.0002')` is 0.02 %. */
export async function funding(coin, rate) {
  const r = await fetch(`${here.exchange}/test/set-funding`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol: `${coin}-PERP`, rate: String(rate) }),
  });
  if (!r.ok) fail(`the funding of ${coin} can't be ${rate}: only a walk with --own-prices has a market of its own`);
  await wait(3000);
}
/** What the phones of this walk's people got, the oldest first. No message leaves the machine (services/svc-notify/src/channels/test-outbox.ts). */
export function phone() {
  const file = path.join(here.state, 'push-outbox.log');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  return lines.map((line) => {
    const { kind, title, body, quiet, href } = JSON.parse(line.replace('LOCAL-TEST ', ''));
    return { kind, title, body, quiet, href };
  });
}
export const bookLine = ({ orders, positions }) =>
  `the exchange holds ${positions.map((p) => `${p.side} ${p.size} ${p.symbol}`).join(', ') || 'no position'} and ${
    orders
      .slice(0, 6)
      .map((o) => `${o.side} ${o.remaining} ${o.symbol} at ${o.trigger?.price ?? o.trigger?.triggerPrice ?? o.price}`)
      .join(', ') || 'no open order'
  }`;

/** Somebody who can sign up. `older`: as if they had come before the first dollars went into the own wallet, so theirs lie in Spending. */
export function freshTester({ older = false } = {}) {
  const id = `walk${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const who = { email: `${id}@local-test.invalid`, handle: id, password: `TEST-${randomBytes(12).toString('base64url')}-9a`, older };
  if (!older) here.people?.invite(who.email);
  return who;
}
function newestCode(email, purpose) {
  const file = path.join(here.state, 'email-outbox.log');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  const mine = lines.filter((line) => line.includes(`purpose=${purpose} `) && line.includes(` email=${email} `));
  return /\bcode=(\d{6})\b/.exec(mine.at(-1) ?? '')?.[1] ?? null;
}
export async function mailedCode(email, purpose, before = null) {
  for (const end = Date.now() + LONG; Date.now() < end; await wait(250)) {
    const code = newestCode(email, purpose);
    if (!code || code === before) continue;
    if (purpose === 'signup-code') here.people?.wake();
    return code;
  }
  return fail(`no ${purpose} mail reached the TEST mailbox`);
}

/**
 * There is no graphics chip on this machine: every picture a page draws costs processor time, sixty times a second, and most of them nobody looks
 * at. So a page draws when it is used: eight times a second while a call to it runs and AFTER ms longer, which the app's own liquid still takes
 * for motion (it gives up at 200 ms), and then not at all until the next call. Its prices and its state go on meanwhile. Between two steps the
 * whole browser stands still, as in a laptop that is closed for a moment.
 */
const FPS = 8;
const AFTER = 2000;
/** A press waits until what it is meant for stands still over two pictures, so there they come quicker. */
const PRESS_FPS = 30;
const PRESS =
  /^(click|dblclick|tap|hover|check|uncheck|dragAndDrop|mouse|keyboard|touchscreen|fill|type|press|selectOption|scrollIntoView)/;
let browser = null;
let root = null;
let heard = null;
let opening = Promise.resolve();
/** The pictures of all pages go one after the other: two at once and the browser's graphics process ends itself. */
let turn = Promise.resolve();
const pages = new Map();
/** Starts the browser with its first window: one that keeps on disk what it has compiled, so that a page opened again costs a third less. */
async function start(options) {
  const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
  const ctx = await chromium.launchPersistentContext('', {
    ...options,
    // Our own addresses don't exist here, however a step puts one together.
    args: [
      '--disable-gpu',
      '--enable-begin-frame-control',
      '--run-all-compositor-stages-before-draw',
      // With these the browser waits for every part of a picture, and once in ten changes of room it waited for ever: a colour that moves beside
      // the page's own thread held the picture up, and the picture held the colour up.
      '--disable-threaded-animation',
      '--disable-threaded-scrolling',
      '--disable-checker-imaging',
      // Words as wide as in everybody's browser: without it the spaces between them nearly close.
      '--font-render-hinting=none',
      `--host-resolver-rules=MAP *.${ZONE}:443 ${here.door}, MAP *.intafaced.com 127.0.0.1:1`,
      `--ignore-certificate-errors-spki-list=${here.spki}`,
    ],
  });
  const mine = (browser = ctx.browser());
  browser.once('disconnected', () => {
    if (browser === mine) [browser, root, stopped] = [null, null, []];
    for (const page of pages.keys()) if (page.context().browser() === mine) pages.delete(page);
  });
  root = await browser.newBrowserCDPSession();
  // Every call a step makes goes through here, so this is where it shows which page somebody uses.
  const calls = browser._connection;
  // A second browser, after the first was closed, speaks through the same one.
  if (heard === calls) return ctx;
  heard = calls;
  const send = calls.sendMessageToServer.bind(calls);
  calls.sendMessageToServer = async (object, method, ...more) => {
    const resizes = method === 'setViewportSize' || /^Emulation\.\w*DeviceMetrics/.test(more[0]?.method ?? '');
    if (object._type === 'CDPSession' && !resizes) return send(object, method, ...more);
    const page = object._type === 'Page' ? object : (object._page ?? object._frame?._page);
    const used = page ? [pages.get(page)].filter(Boolean) : [...pages.values()];
    for (const one of used) if (one.asleep) await one.goesOn();
    if (method === 'waitForTimeout') return send(object, method, ...more);
    if (page && used[0]?.stuck && performance.now() - used[0].stuck > 10_000)
      fail('the walk’s browser stopped drawing this page, which is no fault of the app: stop this tester and start another one');
    // A page that gets another size while it draws never draws again, so that happens between two pictures.
    if (resizes) {
      const sent = turn.catch(noop).then(() => within(10_000, send(object, method, ...more), 'the page did not take its new size'));
      turn = sent;
      for (const one of used) one.last = performance.now();
      return sent;
    }
    // What waited for a picture happens before anybody asks about the page.
    await Promise.all(used.filter((one) => !one.moves()).map((one) => one.frame().catch(noop)));
    const presses = PRESS.test(method) ? 1 : 0;
    for (const one of used) {
      one.calls++;
      one.presses += presses;
    }
    try {
      return await send(object, method, ...more);
    } finally {
      for (const one of used) {
        one.calls--;
        one.presses -= presses;
        one.last = performance.now();
      }
    }
  };
  return ctx;
}
/** The page a step was busy with. */
export const usedLast = () => [...pages.entries()].sort(([, a], [, b]) => b.last - a.last)[0]?.[0] ?? null;
/** From here on this page's pictures wait to be asked for. */
async function watch(page) {
  const cdp = await page.context().newCDPSession(page);
  const one = { cdp, calls: 0, presses: 0, last: performance.now(), fps: 0, asleep: false, pid: 0, stuck: 0 };
  one.moves = () => !one.asleep && (one.fps > 0 || one.calls > 0 || performance.now() - one.last < AFTER);
  one.frame = () =>
    (turn = turn.catch(noop).then(async () => {
      try {
        await within(5000, cdp.send('HeadlessExperimental.beginFrame'), 'a picture of the page never came');
        one.stuck = 0;
      } catch (e) {
        one.stuck ||= performance.now();
        throw e;
      }
    }));
  one.goesOn = async () => {
    one.asleep = false;
    signal([one.pid], 'SIGCONT');
    await caughtUp(page, 3000);
  };
  hearsAsking(page);
  pages.set(page, one);
  page.once('close', () => pages.delete(page));
  (async () => {
    for (; pages.has(page); await wait(1000 / (one.fps || (one.presses ? PRESS_FPS : FPS)))) if (one.moves()) await one.frame().catch(noop);
  })();
  return one;
}
/** A window of its own, for one person at one size. Whatever page opens in it later, by the app or by a step, is drawn the same way. */
async function windowOf(options) {
  const first = !browser && !options.storageState ? await start(options) : null;
  if (!browser) await (await start({})).pages()[0]?.close();
  const known = async () => (await root.send('Target.getBrowserContexts')).browserContextIds;
  const before = await known();
  const ctx = first ?? (await browser.newContext(options));
  const browserContextId = (await known()).find((id) => !before.includes(id));
  const empty = ctx.pages();
  const watched = new WeakMap();
  ctx.on('page', (page) => watched.set(page, watch(page).catch(noop)));
  ctx.newPage = async () => {
    const target = { url: 'about:blank', ...(browserContextId && { browserContextId }), enableBeginFrameControl: true };
    const [page] = await Promise.all([ctx.waitForEvent('page'), root.send('Target.createTarget', target)]);
    await watched.get(page);
    return page;
  };
  const page = await ctx.newPage();
  await Promise.all(empty.map((one) => one.close()));
  const one = pages.get(page);
  // For whoever judges a motion: this many pictures a second until it is told 0, also while nobody calls.
  return { ctx, page, cdp: one.cdp, draws: (fps) => (one.fps = fps) };
}
let stopped = [];
let rests = 0;
function signal(ids, name) {
  for (const id of ids)
    try {
      if (id > 1) process.kill(id, name);
    } catch {}
}
/** Which process a page lives in shows by who works when it is told to work for a moment. */
async function processOf(cdp, renderers) {
  const spent = () => renderers.map((id) => Number(readFileSync(`/proc/${id}/schedstat`, 'utf8').split(' ')[0]));
  const before = spent();
  await within(
    3000,
    cdp.send('Runtime.evaluate', { expression: 'for (const end = performance.now() + 15; performance.now() < end; );' }),
    'the page does not answer',
  );
  const more = spent().map((now, i) => now - before[i]);
  return renderers[more.indexOf(Math.max(...more))];
}
/** Between two steps nobody looks: the browser stands still and costs nothing. */
export async function rest() {
  if (!root || stopped.length) return;
  const mine = ++rests;
  await turn.catch(noop);
  const all = (await root.send('SystemInfo.getProcessInfo')).processInfo;
  const renderers = all.filter((p) => p.type === 'renderer').map((p) => p.id);
  for (const one of pages.values()) if (!one.asleep) one.pid = pages.size > 1 ? await processOf(one.cdp, renderers).catch(() => 0) : 0;
  // The next step may have begun: what stops now would stand still in the middle of it.
  if (mine !== rests) return;
  for (const one of pages.values()) one.asleep = true;
  await turn.catch(noop);
  if (mine !== rests) return;
  stopped = all.map((p) => p.id);
  signal(stopped, 'SIGSTOP');
}
/** It goes on, and the step begins when the page used last has caught up with what it missed. Another one stands still until it is used. */
export async function wake() {
  rests++;
  if (!stopped.length) {
    for (const one of pages.values()) one.asleep = false;
    return;
  }
  const [now, ...others] = [...pages.values()].sort((a, b) => b.last - a.last);
  const wait = others.map((one) => one.pid).filter((id) => id && id !== now.pid);
  signal(
    stopped.filter((id) => !wait.includes(id)),
    'SIGCONT',
  );
  stopped = [];
  await Promise.all([now, ...others].filter((one) => one && !wait.includes(one.pid)).map((one) => one.goesOn()));
}
/**
 * One person's browser at one size. `state` and `credentials` come from another one's keep(). `invited`: somebody who passed the login in front of the
 * beta, as everybody does whom we send its address. Their account is made on one press; without it a person meets the whole form for signing up.
 */
export async function openTester({
  size = 'laptop',
  state = null,
  credentials = [],
  invited = null,
  shotName = (x) => `${size}-${x}.webp`,
} = {}) {
  if (!SIZES[size]) fail(`no screen size ${size}`);
  // One after the other: a window is known by the one id that is new.
  const made = opening.catch(noop).then(() => windowOf({ ...SIZES[size], baseURL: PUBLIC, ...(state && { storageState: state }) }));
  opening = made;
  const { ctx, page, cdp, draws } = await made;
  if (invited) await ctx.addCookies([{ name: PASSED_COOKIE, value: invited.email, url: PUBLIC, secure: true, httpOnly: true }]);
  // Nothing else runs on this machine: what isn't there after 20 seconds isn't coming, and the step says so at once.
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(LONG);
  let wallet = null;
  page.on('response', async (r) => {
    if (!/embeddedWallet\.(?:status|create)(?:\?|$)/.test(r.url()) || !r.ok()) return;
    const said = await r.json().catch(() => null);
    const made = (Array.isArray(said) ? said[0] : said)?.result?.data?.wallet;
    if (made?.address) wallet = { address: made.address, id: String(made.providerWalletId ?? '') };
  });
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
  const snap = async (name, shot = {}) => {
    // A tenth of the same picture as PNG, and made in half the time.
    const type = shot.type ?? 'webp';
    const file = shotName(String(name).replace(/\.(png|webp|jpe?g)$/, '')).replace(/webp$/, type);
    if (size === 'laptop') await page.mouse.move(SIZES.laptop.viewport.width / 2, SIZES.laptop.viewport.height - 10);
    await wait(600);
    await page.screenshot({ type, ...(type !== 'png' && { quality: 75 }), ...shot, path: path.join(here.out, file) });
    return file;
  };
  const t = {
    browser,
    ctx,
    page,
    size,
    snap,
    draws,
    go: (to) => go(page, to),
    newestCode: async (email, purpose) => newestCode(email, purpose),
    mailedCode,
    settle: () => settlePage(page),
    keep: async () => ({
      credentials: (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
      state: await ctx.storageState(),
    }),
    madeWallet: () => wallet,
    wallet: () => wallet,
    /** The address they trade with. A second window of the same person makes no wallet of its own and is told. */
    user: null,
  };
  return Object.assign(
    t,
    everyday(t, () => t.user ?? wallet?.address?.toLowerCase() ?? fail('no wallet yet')),
  );
}
/** The rooms by the buttons that lead there. */
const ROOMS = { '/home': 'Home', '/trade': 'Markets', '/money': 'Money', '/money/activity': 'Activity', '/trade/futures': 'Open the desk' };
/** Walks to a room as a person does, by its button and from the desk over Home, for a third of what a page costs that loads anew. Where no button leads there it loads. */
export async function go(page, where) {
  const to = String(where).replace(PUBLIC, '');
  const press = async (room) => {
    const there = (u) => u.pathname === room;
    const by = (role) => page.getByRole(role, { name: ROOMS[room], exact: true });
    const seen = by('button').or(by('tab')).filter({ visible: true }).first();
    if (there(new URL(page.url())) || !(await vis(seen))) return false;
    // Under an open sheet the button stands there and nobody can press it: then the room is loaded.
    if (
      !(await seen.click({ timeout: 1500 }).then(
        () => true,
        () => false,
      ))
    )
      return false;
    return page.waitForURL(there, { timeout: 3000, waitUntil: 'commit' }).then(
      () => true,
      () => false,
    );
  };
  const walked = ROOMS[to] && ((await press(to)) || (to !== '/home' && (await press('/home')) && (await press(to))));
  if (!walked) await page.goto(PUBLIC + to);
  return settlePage(page);
}

const letIn = async (page, what) => {
  const inside = await page
    .waitForURL((u) => !/^\/(login|register)/.test(u.pathname))
    .then(
      () => true,
      () => false,
    );
  if (!inside) fail(`${what} "${(await squash(page.locator('body'))).slice(0, 200)}"`);
};
export async function signUp(t, who) {
  const p = t.page;
  t.who = who;
  const fill = (name, value) => field(p, name).fill(value);
  await p.goto(`${PUBLIC}/register`);
  await fill('Email', who.email);
  await btn(p, 'Send code').click();
  await fill('6-digit code', await t.mailedCode(who.email, 'signup-code'));
  await fill('Full legal name', 'TEST Walk Person');
  await fill('Birth date · DDMMYYYY', '01051990');
  for (const list of ['Nationality', 'Country of residence']) await field(p, list).selectOption('DE');
  await p.getByRole('radio', { name: 'No', exact: true }).check();
  await btn(p, 'Choose a password').click();
  await fill('Choose a password', who.password);
  await btn(p, 'Create account').click();
  await letIn(p, 'after "About you"');
}
export async function signIn(t, who) {
  const p = t.page;
  const before = newestCode(who.email, 'new-device-code');
  await p.goto(`${PUBLIC}/login?redirect=/home`);
  await btn(p, 'Password').click();
  await field(p, 'Email, phone or handle').fill(who.email);
  await field(p, 'Password').fill(who.password);
  await btn(p, 'Sign in').click();
  const asks = p.getByRole('heading', { name: 'Verify this browser', exact: true });
  await Promise.race([asks.waitFor(), p.waitForURL((u) => !u.pathname.startsWith('/login'))]).catch(noop);
  if (await asks.isVisible()) await field(p, '6-digit code').fill(await t.mailedCode(who.email, 'new-device-code', before));
  await letIn(p, 'after the password');
  await t.settle();
}
/** Signs in with the same call the sign-in page makes, without drawing that page. Whether the page itself works, signIn() shows. */
export async function comeIn(t, who) {
  await t.page.goto(`${PUBLIC}/api/identity/trpc/auth.login`);
  return t.page.evaluate(
    (body) =>
      fetch('/api/identity/trpc/auth.login', { method: 'POST', headers: { 'content-type': 'application/json' }, body }).then(
        async (r) => r.ok && Boolean((await r.json())?.result?.data?.accessToken),
      ),
    JSON.stringify({ identifier: who.email, password: who.password }),
  );
}
/** The same person at another size, in a window of its own and signed in there. */
export async function sameAt(size, t, who, more = {}) {
  const { state, credentials } = await t.keep();
  state.cookies = state.cookies.filter((c) => c.name !== 'ifc_rt');
  const other = await openTester({ size, state, credentials, ...more });
  other.user = t.user ?? t.wallet()?.address?.toLowerCase() ?? null;
  await comeIn(other, who);
  return other;
}
/** The tester's Home at one size, signed in. */
export async function home(t, who) {
  await go(t.page, '/home');
  if (await vis(btn(t.page, 'Sign in').first())) await signIn(t, who);
  return t;
}
/** Waits for the wallet the app makes, the play money it is given at the exchange, and the first dollars beside it. */
export async function getFunded(t) {
  const until = async (what, ask) => {
    for (const end = Date.now() + 2 * LONG; ; await wait(500)) {
      const got = await ask();
      if (got) return got;
      if (Date.now() > end) fail(`${what}; "${(await squash(t.page.locator('body'))).slice(0, 160)}"`);
    }
  };
  const made = await until('no wallet', async () => t.madeWallet());
  const dollars = t.who?.older ? here.people?.older(t.who.email) : here.people?.paid(made.address);
  dollars?.catch(noop);
  await until('no play money for the new wallet', async () => (await venueMoney(made.address).catch(() => 0n)) > 0n);
  await dollars;
  return made;
}
/**
 * The two things the app asks a person once, before a first order: may this browser trade, and our fee. Review stands there before the app has
 * asked the exchange about either, so only the exchange's own answer about the fee, the second of the two, says that both are given.
 */
export async function allowTrading(t) {
  let given = false;
  const hears = async (r) => {
    // The app may ask it together with other things: then its answer stands among theirs, in the order they were asked.
    const u = new URL(r.url());
    const asked = u.pathname.endsWith('/together') ? u.searchParams.getAll('ask') : [u.pathname];
    const at = asked.findIndex((one) => one.split('?')[0].endsWith('/venue/builder-fee-approval'));
    if (at < 0 || !r.ok()) return;
    const said = await r.json().catch(noop);
    const fee = u.pathname.endsWith('/together') ? said?.answers?.[at]?.body : said;
    if ((units(fee?.value) ?? 0n) > 0n) given = true;
  };
  t.page.on('response', hears);
  await go(t.page, '/trade/futures');
  const ticket = t.page.getByRole('form', { name: /^Order for / });
  const ask = ticket.getByRole('button', { name: /^(Allow|Agree to the fee)/ }).first();
  for (const end = Date.now() + LONG; !given || (await vis(ask)); await wait(200)) {
    if (Date.now() > end) fail(`trading was not allowed: "${(await squash(ticket)).slice(0, 200)}"`);
    if (await vis(ask)) await ask.click({ timeout: 2000 }).catch(noop);
  }
  t.page.off('response', hears);
}
/**
 * Sets this machine's clock, for everything that runs on it: `await kit.clock('2026-12-27T23:58:30Z')`, then wait for the day to end. Forward
 * only, and best for the pages beside the app: the app's own prices come from outside, and look old after a jump.
 */
export async function clock(to) {
  const at = new Date(to);
  if (!(at > new Date())) fail(`the clock goes forward only, and here it is ${new Date().toISOString()}`);
  for (const args of [
    ['timedatectl', 'set-ntp', 'false'],
    ['date', '-u', '-s', at.toISOString()],
  ])
    execFileSync('sudo', ['-n', ...args]);
}
/**
 * Somebody else with an account, a wallet and play money of their own, for a walk that needs two people. Their first dollars lie in their own wallet,
 * as for everybody new. With `{ older: true }` they lie in Spending, as they still do for some who came earlier.
 */
export async function another(size = 'laptop', name = 'second', { older = false } = {}) {
  const who = freshTester({ older });
  const shotName = (x) => `${name}-${size}-${x}.webp`;
  let t = await openTester({ shotName });
  await signUp(t, who);
  const user = (await getFunded(t)).address.toLowerCase();
  await allowTrading(t);
  if (size !== 'laptop') {
    // The phone's desk keeps its order form behind a button, so trading is allowed on a laptop first, as for the first person.
    const laptop = t;
    t = await sameAt(size, laptop, who, { shotName });
    await laptop.ctx.close();
  }
  return Object.assign(t, { who, user });
}
