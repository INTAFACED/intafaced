#!/usr/bin/env node
/**
 * RULER (branch only, never merged). What the new screens cost and how fast they stand, with a full account and the recorded market, in a real browser.
 *   full-account.mjs setup                          on a stack that is up: signs a person up, fills the account, opens the exchange, allows trading
 *   full-account.mjs measure [--only home/mac,…] [--rest 20] [--times 3] [--out file.json]
 *   full-account.mjs press --only home/mac,… [--most 12]     how long the page takes to answer a press
 *   full-account.mjs profile home/mac [--rest 15] [--out folder]     where the processor goes, while it opens and at rest
 * LOCAL_STACK_SLOT or LOCAL_STACK_STATE names the stack. Everything is TEST: the person, the wallet, the money.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localStackState, stackPids, stackRecords, stackUrl } from '../scripts/local-test-facts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const STATE = localStackState();
const KEPT = path.join(STATE, 'ruler.json');
const PROFILE = path.join(STATE, 'ruler-browser');
const REAL_APP = path.join(REPO, 'apps/customer/tests/real-app');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const [command, ...rest] = process.argv.slice(2);
const PLAIN = stackUrl('customer');
/** `RULER_ORIGIN`: the same page through `h2.mjs`, as the beta gives it. A wallet signs the address it is linked at, so that happens at the stack's own. */
const ORIGIN = (['setup', 'signup', 'fill', 'allow'].includes(command) ? null : process.env.RULER_ORIGIN) || PLAIN;
const given = (name, or) => (rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : or);

const SCREENS = {
  home: '/home',
  desk: '/trade/futures?symbol=BTC-PERP',
  money: '/money',
  activity: '/money/activity',
  coin: '/coin/ETH',
  markets: '/trade',
};
/** The owner's own laptop, and the phone the testers use. */
const DEVICES = {
  mac: { width: 1710, height: 980, deviceScaleFactor: 2, mobile: false },
  phone: { width: 393, height: 852, deviceScaleFactor: 3, mobile: true },
};
const HZ = 100;

/** Every process with its parent, its processor seconds and its command. */
function processes() {
  const all = new Map();
  if (process.platform === 'darwin') {
    const text = execFileSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,time=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 });
    for (const line of text.split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+([\d:.]+)\s+(.*)$/.exec(line);
      if (m)
        all.set(Number(m[1]), { ppid: Number(m[2]), cpu: m[3].split(':').reduce((sum, part) => sum * 60 + Number(part), 0), line: m[4] });
    }
    return all;
  }
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const text = fs.readFileSync(`/proc/${name}/stat`, 'utf8'),
        f = text.slice(text.lastIndexOf(')') + 2).split(' ');
      const line = fs.readFileSync(`/proc/${name}/cmdline`, 'utf8');
      all.set(Number(name), { ppid: Number(f[1]), cpu: (Number(f[11]) + Number(f[12])) / HZ, line });
    } catch {
      // it ended meanwhile
    }
  }
  return all;
}
/** Processor seconds of the browser, by kind of process. */
function browserCpu() {
  const out = {};
  for (const [pid, own] of processes()) {
    if (!own.line.includes(PROFILE) && !browserCpu.of?.has(own.ppid)) continue;
    (browserCpu.of ??= new Set()).add(pid);
    const kind = /--type=([a-z-]+)/.exec(own.line)?.[1] ?? 'browser';
    out[kind] = (out[kind] ?? 0) + own.cpu;
  }
  return out;
}
/** Processor seconds of the stack, by service, its children (postgres) with it. */
function servicesCpu() {
  const names = new Map(Object.entries(stackRecords(STATE)).map(([name, r]) => [r?.pid, name]));
  const roots = new Set(stackPids(STATE)),
    out = {};
  for (const [pid, own] of processes()) {
    const root = roots.has(pid) ? pid : roots.has(own.ppid) ? own.ppid : null;
    if (root === null) continue;
    const name = names.get(root) ?? 'postgres';
    out[name] = (out[name] ?? 0) + own.cpu;
  }
  return out;
}
const less = (after, before) => Object.fromEntries(Object.entries(after).map(([k, v]) => [k, Number((v - (before[k] ?? 0)).toFixed(2))]).filter(([, v]) => v > 0)); // prettier-ignore

const trusted = () =>
  ORIGIN.startsWith('https:') ? [`--ignore-certificate-errors-spki-list=${execFileSync('node', [path.join(HERE, 'h2.mjs'), '--key'], { encoding: 'utf8' }).trim()}`] : []; // prettier-ignore
async function open({ wallet }) {
  const { chromium } = await import('@playwright/test');
  const context = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chromium',
    headless: true,
    viewport: null,
    baseURL: ORIGIN,
    args: ['--disable-best-effort-tasks', '--window-size=1710,1067', ...trusted()],
  });
  const page = context.pages()[0] ?? (await context.newPage());
  // What the browser remembers of this person lies under the address of before; the sign-in is a cookie, which doesn't know a port.
  const moved = path.join(STATE, 'ruler-moved');
  if (ORIGIN !== PLAIN && !fs.existsSync(moved)) {
    await page.goto(`${PLAIN}/assets/no-eval-v1.js`);
    const kept = await page.evaluate(() => Object.entries(localStorage));
    await page.goto(`${ORIGIN}/assets/no-eval-v1.js`);
    await page.evaluate((all) => all.forEach(([key, value]) => localStorage.setItem(key, value)), kept);
    fs.writeFileSync(moved, '');
    console.log('moved', kept.length, 'things to', ORIGIN);
  }
  if (wallet) {
    const { installTestWallet, TEST_WALLET } = await import(path.join(REAL_APP, 'test-wallet.mjs'));
    await installTestWallet(page, { chainId: wallet.chainId, privateKey: wallet.privateKey });
    // The app remembers an open wallet for the tab alone (features/protocol/wallet/remembered.ts): this tab is the one it was opened in.
    await page.addInitScript((rdns) => {
      window.__testWalletAuthorised?.(true);
      try {
        sessionStorage.setItem('if.web3.wallet', rdns);
      } catch {}
    }, TEST_WALLET.rdns);
  }
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp };
}
/** A page without its account proves nothing, so nothing is measured on one. */
async function withAccount({ page }) {
  const refused = [];
  const hear = async (res) => {
    if (res.url().includes('/api/') && !res.ok()) refused.push(`${res.status()} ${new URL(res.url()).pathname} ${(await res.text().catch(() => '')).slice(0, 160)}`); // prettier-ignore
  };
  page.on('response', hear);
  await page.goto('/home');
  try {
    await page.waitForFunction(() => /What you own/.test(document.body.innerText) && (document.body.innerText.match(/\$[\d,]+\.\d\d/g) ?? []).length > 12, undefined, { timeout: 45_000 }); // prettier-ignore
  } catch {
    await page.screenshot({ path: path.join(STATE, 'ruler-setup.png') });
    throw new Error(`the account isn't on Home: ${refused.slice(0, 12).join('\n')}\n${(await page.innerText('body')).slice(0, 600)}`);
  } finally {
    page.off('response', hear);
  }
  if (refused.length) console.log('refused while it opened:', [...new Set(refused)].slice(0, 6));
}
async function as({ cdp }, device) {
  const d = DEVICES[device];
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...d, screenWidth: d.width, screenHeight: d.height });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: d.mobile });
}

const save = (kept) => fs.writeFileSync(KEPT, JSON.stringify(kept), { mode: 0o600 });
const saved = () => JSON.parse(fs.readFileSync(KEPT, 'utf8'));

/** A TEST person on a stack whose exchange is off. */
async function signup() {
  const { signUpInBrowser } = await import(path.join(REAL_APP, 'stack.mjs'));
  const { localTestDeviceState } = await import('../scripts/local-test-facts.mjs');
  const { generatePrivateKey, privateKeyToAccount } = await import(
    path.join(REPO, 'apps/customer/node_modules/viem/_esm/accounts/index.js')
  );
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const privateKey = generatePrivateKey(),
    owner = privateKeyToAccount(privateKey).address.toLowerCase();
  const handle = `ruler${Date.now().toString(36)}`;
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
  const one = await open({});
  await one.context.addCookies(localTestDeviceState().cookies);
  await as(one, 'mac');
  let user = null;
  one.page.on('response', async (res) => {
    if (res.url().includes('auth.')) user ??= /"userId":"([0-9a-f-]{36})"/.exec(await res.text().catch(() => ''))?.[1] ?? null;
  });
  await signUpInBrowser(one.page, who, { landing: '/verification' });
  await wait(1_500);
  await one.context.close();
  if (!user) throw new Error("whose account this is wasn't said");
  save({ user, owner, who, wallet: { privateKey, chainId: null } });
  console.log('signed up');
}

/** The past of a full account, lived into the exchange's file while the exchange stands still; then the exchange opens. */
async function fill() {
  const { restartWithSetting } = await import(path.join(REAL_APP, 'stack.mjs'));
  const { fillAccount } = await import('./fill.mjs');
  const { keepFilled } = await import('../beta/active-account-kept.mjs');
  const market = path.join(STATE, 'ruler-market');
  if (!fs.existsSync(path.join(market, 'recorded.json'))) throw new Error(`the recorded market is missing: ${market}`);
  const kept = saved();
  console.log('filled', JSON.stringify(await fillAccount({ state: STATE, market, owner: kept.owner, user: kept.user })));
  await keepFilled({ state: STATE, bank: null, partner: null });
  process.env.LOCAL_STACK_USER_VENUE = 'practice-test'; // every later restart asks for the same exchange
  restartWithSetting('trade', 'LOCAL_STACK_USER_VENUE', 'practice-test');
  const venue = await (await fetch(`${stackUrl('test-venue')}/venue`)).json();
  save({ ...kept, wallet: { ...kept.wallet, chainId: venue.chainId } });
}

/** Switches the new screens on, signs in with the TEST wallet and gives each permission the ticket asks for (`openToTrade` in the walks). */
async function allow() {
  const { restartWithSetting } = await import(path.join(REAL_APP, 'stack.mjs'));
  restartWithSetting('identity', 'LOCAL_STACK_NEXT_FRONT', 'everyone');
  const kept = saved(),
    one = await open(kept);
  await as(one, 'mac');
  const { page } = one;
  const picture = path.join(STATE, 'ruler-setup.png');
  try {
    await page.goto('/login?redirect=%2Fverification');
    // the sign-in of before may still stand; then this address leads on by itself
    const field = page.locator('input[name=identifier]');
    const inside = page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 });
    if (await Promise.race([inside.then(() => false), field.waitFor({ timeout: 60_000 }).then(() => true)])) {
      await field.fill(kept.who.email);
      await page.locator('input[name=password]').fill(kept.who.password);
      await page.getByRole('button', { name: /^sign in$/i }).click();
    }
    await inside;
    await page.goto('/trade/futures');
    const ticket = page.getByRole('form', { name: /^Order for / });
    const next = ticket.locator('.orderAction button.cta[type="button"]').filter({ hasNotText: /^Waiting for your wallet$/ });
    const ready = ticket.locator('button[type="submit"]:enabled');
    for (let asked = 0; asked < 6; asked += 1) {
      const there = await ready.or(next).first().waitFor({ timeout: asked < 4 ? 60_000 : 20_000 }).then(() => true, (e) => { if (asked < 4) throw e; return false; }); // prettier-ignore
      if (!there) {
        console.log('everything is allowed, and the ticket still waits:', await ticket.locator('.orderAction').innerText());
        break;
      }
      if (await ready.isVisible()) break;
      const words = await next.textContent();
      console.log('allows:', words);
      await next.click();
      await next.filter({ hasText: words }).waitFor({ state: 'hidden', timeout: 60_000 });
    }
    await wait(3_000);
  } finally {
    await page.screenshot({ path: picture });
    await one.context.close();
  }
  console.log('ready', picture);
}

const metricsOf = async (cdp) =>
  Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
const spent = (a, b) => ({
  task: Number((b.TaskDuration - a.TaskDuration).toFixed(3)),
  script: Number((b.ScriptDuration - a.ScriptDuration).toFixed(3)),
  style: Number((b.RecalcStyleDuration - a.RecalcStyleDuration).toFixed(3)),
  layout: Number((b.LayoutDuration - a.LayoutDuration).toFixed(3)),
});
function wire(cdp) {
  const now = { requests: 0, api: 0, bytes: 0, frames: 0, frameBytes: 0, urls: {} };
  // Each answer of our services while a screen opens: when it was asked for and when it was there, in ms from the page's own beginning.
  let [asked, began] = [new Map(), null];
  cdp.on('Network.requestWillBeSent', ({ requestId, request, timestamp, type }) => {
    now.requests += 1;
    const { pathname } = new URL(request.url);
    if (type === 'Document') [asked, began] = [new Map(), timestamp];
    else if (began !== null && !pathname.startsWith('/api') && /^http/.test(request.url)) {
      asked.set(requestId, {
        name: `FILE ${type} ${pathname.split('/').at(-1).slice(0, 60)}`,
        from: Math.round((timestamp - began) * 1000),
        to: null,
        kb: 0,
      });
    } else if (began !== null && pathname.startsWith('/api')) {
      const name = pathname.replace(/^\/api\//, '').replace(/0x[0-9a-f]{8,}/gi, '0x…');
      const more = new URL(request.url).search.replace(/0x[0-9a-f]{8,}/gi, '0x…').slice(0, 70);
      asked.set(requestId, { name: `${name}${more}`, from: Math.round((timestamp - began) * 1000), to: null, kb: 0 });
    }
    if (pathname.startsWith('/api')) {
      now.api += 1;
      const name = pathname.replace(/0x[0-9a-f]{8,}/gi, '0x…').slice(0, 80);
      now.urls[name] = (now.urls[name] ?? 0) + 1;
    }
  });
  cdp.on('Network.dataReceived', ({ requestId, dataLength }) => {
    const one = asked.get(requestId);
    if (one) one.kb += dataLength / 1024;
  });
  cdp.on('Network.loadingFinished', ({ requestId, timestamp, encodedDataLength }) => {
    now.bytes += encodedDataLength;
    const one = asked.get(requestId);
    if (one) one.to = Math.round((timestamp - began) * 1000);
  });
  cdp.on('Network.webSocketFrameReceived', ({ response }) => {
    now.frames += 1;
    now.frameBytes += response.payloadData.length;
  });
  const waterfall = () => [...asked.values()].map(({ name, from, to, kb }) => [from, to, Math.round(kb), name]);
  return { now: () => structuredClone(now), waterfall };
}
const wireLess = (b, a) => ({
  requests: b.requests - a.requests,
  api: b.api - a.api,
  kb: Math.round((b.bytes - a.bytes) / 1024),
  frames: b.frames - a.frames,
  frameKb: Math.round((b.frameBytes - a.frameBytes) / 1024),
  urls: Object.fromEntries(Object.entries(b.urls).map(([k, v]) => [k, v - (a.urls[k] ?? 0)]).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).slice(0, 25)), // prettier-ignore
});

/** When the last figure stood: from then on the page holds as many figures as at the end, and nothing says that it still loads. */
function standsAt(frames, until) {
  const settled = frames.filter((f) => f.t <= until);
  const end = settled.at(-1);
  if (!end) return null;
  let at = null;
  for (const f of settled) {
    const whole = f.digits >= end.digits * 0.97 && f.waits.length <= end.waits.length && f.busy <= end.busy;
    if (!whole) at = null;
    else at ??= f.t;
  }
  // a page that still says it reads something has not shown its last figure
  const done = end.waits.length === 0 && end.busy === 0;
  return { at, done, digits: end.digits, waits: end.waits.slice(0, 6), first: settled.find((f) => f.digits >= 5)?.t ?? null };
}

/** One question and its answer between somebody in Bali and the beta, as measured there: the first byte after 150 to 210 ms. */
const FAR_MS = 150;
/** Bytes a second of a good phone line: 20 Mbit. */
const LINE = 2_500_000;

async function measure() {
  const kept = JSON.parse(fs.readFileSync(KEPT, 'utf8'));
  const restS = Number(given('rest', '20')),
    times = Number(given('times', '2')),
    openS = Number(given('open', '10'));
  const only = given('only', null)?.split(',') ?? Object.keys(SCREENS).flatMap((s) => Object.keys(DEVICES).map((d) => `${s}/${d}`));
  const one = await open(kept);
  const { page, cdp, context } = one;
  await page.addInitScript({ path: path.join(HERE, 'page.js') });
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  await cdp.send('Network.enable');
  const net = wire(cdp);
  const errors = [];
  const chip = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2'),
      ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'none';
  });
  console.log('draws with', chip);
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  if (given('pictures', null)) fs.mkdirSync(given('pictures'), { recursive: true });
  const all = {};
  const quiet0 = servicesCpu();
  await wait(8_000);
  const quiet = less(servicesCpu(), quiet0);
  // The files are in the browser's cache from here on, as they are for somebody who comes back.
  for (const device of new Set(only.map((o) => o.split('/')[1]))) {
    await as(one, device);
    await withAccount(one);
    await wait(5_000);
  }
  // The price histories are in the exchange's memory from here on, as they are on the beta, which has run for hours: a fresh one may only read a few a minute.
  if (!fs.existsSync(path.join(STATE, 'ruler-warm')) || given('warm', null)) {
    const from = Date.now();
    for (const what of only) {
      const [screen, device] = what.split('/');
      await as(one, device);
      for (let i = 0; i < 6; i += 1) {
        const late = [];
        const hear = (res) => res.url().includes('/candles') && res.status() >= 400 && late.push(res.status());
        page.on('response', hear);
        await page.goto(SCREENS[screen], { waitUntil: 'commit' });
        await wait(15_000);
        page.off('response', hear);
        if (late.length === 0) break;
      }
    }
    fs.writeFileSync(path.join(STATE, 'ruler-warm'), '');
    console.log('warm after', Math.round((Date.now() - from) / 1000), 's');
  }
  for (const what of only) {
    const [screen, device] = what.split('/');
    await as(one, device);
    // ---- what opening costs
    await page.goto('about:blank');
    await wait(500);
    const n0 = net.now(),
      b0 = browserCpu();
    await page.goto(SCREENS[screen], { waitUntil: 'commit' });
    await wait(openS * 1000);
    const m1 = await metricsOf(cdp),
      opened = {
        ...spent({ TaskDuration: 0, ScriptDuration: 0, RecalcStyleDuration: 0, LayoutDuration: 0 }, m1),
        ...wireLess(net.now(), n0),
      };
    const r1 = await page.evaluate(() => ({ commits: window.__ruler.commits, long: window.__ruler.long }));
    opened.browser = less(browserCpu(), b0);
    opened.commits = r1.commits;
    opened.longTasks = {
      n: r1.long.length,
      ms: r1.long.reduce((s, [, d]) => s + d, 0),
      longest: Math.max(0, ...r1.long.map(([, d]) => d)),
    };
    // ---- what an open page costs while nobody touches it
    await wait(3_000);
    const [m2, n2, b2, s2, t2, c2] = [await metricsOf(cdp), net.now(), browserCpu(), servicesCpu(), Date.now(), await page.evaluate(() => ((window.__ruler.deep = false), window.__ruler.commits))]; // prettier-ignore
    await wait(restS * 1000);
    const [m3, n3, b3, s3, t3, c3] = [await metricsOf(cdp), net.now(), browserCpu(), servicesCpu(), Date.now(), await page.evaluate(() => window.__ruler.commits)]; // prettier-ignore
    const seconds = (t3 - t2) / 1000,
      cpu = spent(m2, m3),
      share = (x) => Number(((100 * x) / seconds).toFixed(1));
    const atRest = {
      core: share(cpu.task),
      script: share(cpu.script),
      style: share(cpu.style),
      layout: share(cpu.layout),
      browser: Object.fromEntries(Object.entries(less(b3, b2)).map(([k, v]) => [k, share(v)])),
      services: Object.fromEntries(Object.entries(less(s3, s2)).map(([k, v]) => [k, share(v)])),
      commits: Number(((c3 - c2) / seconds).toFixed(1)),
      ...wireLess(n3, n2),
    };
    // ---- when the last figure stands
    const stands = [],
      far = [],
      cold = [];
    await page.evaluate(() => sessionStorage.setItem('ruler-time', '1'));
    for (let i = 0; i < times * 3; i += 1) {
      // two of three openings are as far from the services as somebody who uses the beta, and one of those finds a new version there
      const [away, fresh] = [i % 3 > 0, i % 3 === 2];
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: away ? FAR_MS : 0,
        downloadThroughput: away ? LINE : -1,
        uploadThroughput: away ? LINE : -1,
      });
      await page.goto('about:blank');
      // emptying the cache never ends over HTTP/2, so this opening leaves it aside
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: fresh });
      await wait(400);
      await page.goto(SCREENS[screen], { waitUntil: 'commit' });
      await wait(openS * 1000);
      const frames = await page.evaluate(() => (clearInterval(window.__ruler.timer), window.__ruler.frames));
      (fresh ? cold : away ? far : stands).push({ ...standsAt(frames, openS * 1000), frames: frames.map((f) => [f.t, f.digits, f.waits.length, f.busy, f.waits.slice(0, 4).join(' | ')]), waterfall: net.waterfall() }); // prettier-ignore
    }
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    await page.evaluate(() => sessionStorage.removeItem('ruler-time'));
    all[what] = { opened, atRest, stands, far, cold };
    if (given('pictures', null)) await page.screenshot({ path: path.join(given('pictures'), `${screen}-${device}.png`) });
    const said = (all) => all.map((x) => `${x.first}→${x.at}${x.done ? '' : '+'}`).join(' ');
    const s = `${said(stands)} far ${said(far)} cold ${said(cold)}`;
    console.log(`${what.padEnd(15)} opens ${opened.task.toFixed(2)} s cpu, ${opened.longTasks.n} long (${opened.longTasks.longest}), ${opened.api} calls, ${opened.kb} kB, ${opened.commits} commits | stands ms ${s} | rest ${atRest.core}% (js ${atRest.script} style ${atRest.style} layout ${atRest.layout}) renderer ${atRest.browser.renderer ?? 0}% gpu ${atRest.browser['gpu-process'] ?? 0}%, ${atRest.commits} commits/s, ${atRest.api} calls, ${atRest.frames} frames ${atRest.frameKb} kB`); // prettier-ignore
  }
  const out = {
    sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim(),
    at: new Date().toISOString(),
    chip,
    restS,
    openS,
    quiet,
    errors,
    all,
  };
  if (given('out', null)) fs.writeFileSync(given('out'), JSON.stringify(out, null, 1));
  if (errors.length) console.log('page errors', errors.slice(0, 5));
  await context.close();
}

/** Not pressed by the ruler: what signs out, and what asks for something that isn't about speed. */
const LEFT_ALONE = /sign out|hide my|log out|allow|agree|wallet|download|delete|full ?screen/i;
/** One visible button of each kind on the page, in the order they stand. */
const kindsOf = (page) =>
  page.evaluate((left) => {
    const seen = new Set(),
      out = [];
    for (const el of document.querySelectorAll(
      '#root button, #root a[href], #root [role="tab"], #root [role="option"], #root [role="row"][tabindex]',
    )) {
      const b = el.getBoundingClientRect(),
        words = (el.getAttribute('aria-label') || el.innerText || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (el.disabled || b.width < 6 || b.height < 6 || b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth) continue;
      const [x, y] = [b.left + b.width / 2, b.top + b.height / 2],
        top = document.elementFromPoint(x, y);
      if (!top || !(el.contains(top) || top.contains(el)) || new RegExp(left, 'i').test(words)) continue;
      const kind = `${el.tagName}.${String(el.className).split(' ')[0]}<${el.parentElement?.tagName}.${String(el.parentElement?.className).split(' ')[0]}`;
      if (seen.has(kind)) continue;
      seen.add(kind);
      out.push({ kind, words, x, y });
    }
    return out;
  }, LEFT_ALONE.source);

/** How long the page takes to answer a press: the next picture, and the moment everything it brought stands. */
async function press() {
  const kept = saved(),
    one = await open(kept),
    { page, cdp, context } = one;
  await page.addInitScript({ path: path.join(HERE, 'page.js') });
  const most = Number(given('most', '12'));
  // with a folder, every press leaves a profile of the page's own functions
  const folder = given('profiles', null);
  if (folder) {
    fs.mkdirSync(folder, { recursive: true });
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  }
  const all = {};
  for (const what of given('only').split(',')) {
    const [screen, device] = what.split('/');
    await as(one, device);
    await withAccount(one);
    await page.evaluate(() => sessionStorage.setItem('ruler-time', '1'));
    const fresh = async () => {
      await page.goto(SCREENS[screen]);
      await wait(6_000);
    };
    await fresh();
    const kinds = await kindsOf(page),
      rows = [];
    const tap = async (x, y) => {
      if (!DEVICES[device].mobile) return page.mouse.click(x, y);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await wait(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    let clean = true;
    const time = async (name, act) => {
      if (folder) await cdp.send('Profiler.start');
      const t0 = await page.evaluate(() => ((window.__ruler.events = []), performance.now()));
      await act();
      await wait(folder ? 600 : 1_300);
      if (folder) {
        const { profile: got } = await cdp.send('Profiler.stop');
        const file = `${screen}-${device}-${String(rows.length).padStart(2, '0')}-${name.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 40)}`;
        fs.writeFileSync(path.join(folder, `${file}.cpuprofile`), JSON.stringify(got));
        await wait(700);
      }
      const got = await page.evaluate((from) => ({ events: window.__ruler.events, long: window.__ruler.long.filter(([at]) => at >= from), frames: window.__ruler.frames.filter((f) => f.t >= from) }), t0); // prettier-ignore
      const slow = got.events.sort((a, b) => b.ms - a.ms)[0];
      const waits = got.frames.filter((f) => f.waits.length + f.busy > 0).at(-1);
      rows.push({
        name,
        ms: slow?.ms ?? 0,
        work: slow?.work ?? 0,
        waited: slow?.waited ?? 0,
        what: slow?.what ?? 'under 16 ms',
        stands: got.frames.length ? Math.round(got.frames.at(-1).t - t0) : 0,
        waits: waits?.waits.slice(0, 4) ?? [],
        long: got.long.map(([at, ms]) => [Math.round(at - t0), ms]),
      });
    };
    for (const { kind, words, x, y } of kinds.slice(0, most)) {
      if (!clean) await fresh();
      await time(`${words || '(no name)'} · ${kind}`, () => tap(x, y)).catch((e) =>
        rows.push({ name: words, error: String(e).slice(0, 120) }),
      );
      clean = false;
    }
    if (!DEVICES[device].mobile) {
      await fresh();
      await time('⌘K', () => page.keyboard.press('Control+k'));
      for (const key of 'eth long')
        await time(`⌘K, then ${key === ' ' ? 'space' : key}`, () => page.keyboard.press(key === ' ' ? 'Space' : key));
    }
    // The same press on a page that does nothing: what the test browser itself takes.
    await page.goto('about:blank');
    await page.setContent(
      '<meta name="viewport" content="width=device-width, initial-scale=1"><button style="position:absolute;inset:0;touch-action:manipulation">x</button>',
    );
    await page.evaluate(() => {
      window.own = [];
      document.querySelector('button').onclick = (e) => (e.target.textContent = String(Math.random()));
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.interactionId) window.own.push({ ms: Math.round(e.duration), waited: Math.round(e.processingStart - e.startTime) }); // prettier-ignore
      }).observe({ type: 'event', durationThreshold: 16 });
    });
    const empty = [];
    for (let i = 0; i < 9; i++) {
      await page.evaluate(() => (window.own = []));
      await tap(200, 200);
      await wait(500);
      const slow = (await page.evaluate(() => window.own)).sort((a, b) => b.ms - a.ms)[0];
      empty.push(slow ?? { ms: 0, waited: 0 });
    }
    all[what] = { rows, kinds, empty };
    console.log(`${what} EMPTY PAGE ${empty.map((e) => `${e.ms}/${e.waited}`).join(' ')}`);
    for (const r of rows) console.log(`${what} ${String(r.ms).padStart(5)} ms (work ${r.work}, waited ${r.waited}), stands ${r.stands} ${r.waits?.join(' | ') ?? r.error}  ${r.name}`); // prettier-ignore
  }
  if (given('out', null)) fs.writeFileSync(given('out'), JSON.stringify(all, null, 1));
  await context.close();
}

/** The functions the processor was in, by their own time, from a browser's profile. */
export function heaviest(profile, most = 40) {
  const own = new Map(),
    byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const nameOf = ({ callFrame: f }) =>
    `${f.functionName || '(anonymous)'} ${f.url.split('/').at(-1)}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
  const self = new Map(),
    total = new Map();
  for (const [id, us] of own) {
    const n = byId.get(id);
    self.set(nameOf(n), (self.get(nameOf(n)) ?? 0) + us);
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const name = nameOf(byId.get(at));
      if (!seen.has(name)) total.set(name, (total.get(name) ?? 0) + us);
      seen.add(name);
    }
  }
  const top = (map) =>
    [...map]
      .sort((a, b) => b[1] - a[1])
      .slice(0, most)
      .map(([name, us]) => `${(us / 1000).toFixed(0).padStart(7)} ms  ${name}`);
  return { own: top(self), whole: top(total) };
}

/** Every thread's own processor time by what it did, from the browser's own trace: the drawing that a profile of the page's code can't see. */
export function byThread(events, most = 14) {
  const names = new Map(),
    threads = new Map();
  for (const e of events) {
    if (e.name === 'thread_name') names.set(`${e.pid}/${e.tid}`, e.args.name);
    if (e.ph !== 'X' || e.tdur === undefined) continue;
    const key = `${e.pid}/${e.tid}`;
    if (!threads.has(key)) threads.set(key, []);
    threads.get(key).push(e);
  }
  const out = [];
  for (const [key, list] of threads) {
    list.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const own = new Map(),
      open = [];
    let all = 0;
    for (const e of list) {
      while (open.length && open.at(-1).ts + open.at(-1).dur <= e.ts) open.pop();
      const up = open.at(-1);
      const say = (of, us, n) => {
        const was = own.get(of.name) ?? [0, 0];
        own.set(of.name, [was[0] + us, was[1] + n]);
      };
      if (up) say(up, -e.tdur, 0);
      else all += e.tdur;
      say(e, e.tdur, 1);
      open.push(e);
    }
    out.push({ thread: names.get(key) ?? key, pid: key.split('/')[0], ms: Math.round(all / 1000), own: [...own].sort((a, b) => b[1][0] - a[1][0]).slice(0, most).map(([name, [us, n]]) => [name, Math.round(us / 1000), n]) }); // prettier-ignore
  }
  return out.sort((a, b) => b.ms - a.ms);
}

/** One screen, open and untouched for a while. */
async function hold() {
  const one = await open(saved());
  const [screen, device] = rest[0].split('/');
  await as(one, device);
  await withAccount(one);
  await one.page.goto(SCREENS[screen]);
  // `--every 5`: opened again and again, for what an opening costs the services
  const every = Number(given('every', '0')) * 1000,
    until = Date.now() + Number(given('for', '60')) * 1000;
  while (every && Date.now() < until) {
    await wait(every);
    await one.page.goto(SCREENS[screen], { waitUntil: 'commit' });
  }
  await wait(Math.max(0, until - Date.now()));
  await one.context.close();
}

/** What each question of an opening costs the services: asked again thirty times, one after the other, with what the page itself sent along. */
async function price() {
  const one = await open(saved());
  const [screen, device] = rest[0].split('/');
  await as(one, device);
  await withAccount(one);
  const asked = new Map();
  one.page.on('request', (req) => {
    if (req.method() === 'GET' && req.url().includes('/api/')) asked.set(req.url(), req.allHeaders());
  });
  await one.page.goto(SCREENS[screen]);
  await wait(9_000);
  const all = await Promise.all([...asked].map(async ([url, headers]) => [url, await headers]));
  await one.page.goto('about:blank');
  await wait(4_000);
  const { cookies } = await one.context.storageState();
  const cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const sum = (x) => Object.values(x).reduce((s, v) => s + v, 0);
  const q0 = sum(servicesCpu()),
    t0 = Date.now();
  await wait(12_000);
  const quiet = (sum(servicesCpu()) - q0) / ((Date.now() - t0) / 1000);
  const rows = [],
    N = 30;
  for (const [url, headers] of all) {
    const send = Object.fromEntries(Object.entries(headers).filter(([k]) => !k.startsWith(':') && k !== 'host'));
    const plain = url.replace(ORIGIN, PLAIN);
    let size = 0,
      status = 0;
    const c0 = sum(servicesCpu()),
      from = Date.now();
    for (let i = 0; i < N; i += 1) {
      const got = await fetch(plain, { headers: { ...send, cookie, origin: PLAIN, referer: `${PLAIN}/` } });
      status = got.status;
      size = (await got.arrayBuffer()).byteLength;
    }
    const took = (Date.now() - from) / 1000;
    rows.push([(1000 * (sum(servicesCpu()) - c0 - quiet * took)) / N, (1000 * took) / N, size, status, new URL(url).pathname.replace('/api/', '') + new URL(url).search.replace(/0x[0-9a-f]{40}/g, '0x…').slice(0, 70)]); // prettier-ignore
  }
  rows.sort((a, b) => b[0] - a[0]);
  console.log(
    `${what_(rows.length)} together ${rows.reduce((s, r) => s + r[0], 0).toFixed(0)} ms of processor; quiet ${(100 * quiet).toFixed(1)}%`,
  );
  for (const [cpu, ms, size, status, name] of rows) console.log(`${cpu.toFixed(1).padStart(7)} ms cpu ${ms.toFixed(1).padStart(7)} ms  ${String(Math.round(size / 1024)).padStart(5)} kB ${status} ${name}`); // prettier-ignore
  await one.context.close();
}
const what_ = (n) => `${n} questions`;

/** The page's own thread while a screen opens, a tenth of a second at a time: what it did, or waited for, by the clock. */
export function overTime(events, { step = 100, until = 4_000, most = 6 } = {}) {
  // the page gets a process of its own when it opens: the one that did most
  const count = (e) => events.reduce((n, x) => n + (x.pid === e.pid && x.tid === e.tid ? 1 : 0), 0);
  const main = events.filter((e) => e.name === 'thread_name' && e.args.name === 'CrRendererMain').map((e) => [count(e), e]).sort((a, b) => b[0] - a[0])[0][1]; // prettier-ignore
  const list = events.filter((e) => e.ph === 'X' && e.pid === main.pid && e.tid === main.tid && e.dur > 0).sort((a, b) => a.ts - b.ts || b.dur - a.dur); // prettier-ignore
  const starts = events.filter((e) => e.name === 'navigationStart' && e.pid === main.pid && /^http/.test(e.args?.data?.documentLoaderURL ?? '')); // prettier-ignore
  const from = Math.min(...(starts.length ? starts : list.slice(0, 1)).map((e) => e.ts));
  const label = (e) => {
    const d = e.args?.data ?? {};
    const file = (d.url ?? d.fileName ?? '').replace(/^.*\//, '').replace(/-[\w-]{8}\.js/, '');
    return `${e.name}${d.functionName ? ` ${d.functionName}` : ''}${file ? ` ${file}` : ''}${d.type ? ` ${d.type}` : ''}`;
  };
  const bins = new Map(), all = new Map(); // prettier-ignore
  const add = (map, name, us) => map.set(name, (map.get(name) ?? 0) + us);
  const spend = (name, a, b) => {
    for (let t = a; t < b;) {
      const bin = Math.floor((t - from) / 1000 / step), end = Math.min(b, from + (bin + 1) * step * 1000); // prettier-ignore
      if (bin >= 0 && bin * step < until) {
        if (!bins.has(bin)) bins.set(bin, new Map());
        add(bins.get(bin), name, end - t);
        add(all, name, end - t);
      }
      t = Math.max(end, t + 1);
    }
  };
  // each moment belongs to the innermost thing that was going on
  const open = [];
  let at = 0;
  const close = (to) => {
    while (open.length && open.at(-1).end <= to) {
      const one = open.pop();
      if (one.end > at) spend(one.name, at, one.end);
      at = Math.max(at, one.end);
    }
  };
  for (const e of list) {
    close(e.ts);
    if (open.length && e.ts > at) spend(open.at(-1).name, at, e.ts);
    at = Math.max(at, e.ts);
    open.push({ name: label(e), end: e.ts + e.dur });
  }
  close(Infinity);
  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).filter(([, us]) => us > 2_000).map(([name, us]) => `${(us / 1000).toFixed(0)} ${name}`); // prettier-ignore
  return [
    ...[...bins].sort((a, b) => a[0] - b[0]).map(([bin, map]) => `${String(bin * step).padStart(5)} ${String(Math.round([...map.values()].reduce((x, y) => x + y, 0) / 1000)).padStart(4)}: ${top(map, most).join(' | ')}`), // prettier-ignore
    `--- until ${until} ms`,
    ...top(all, 45),
  ].join('\n');
}

/** The browser's own record of one opening. `openings home/mac,desk/mac` */
async function openings() {
  const folder = given('out', path.join(STATE, 'ruler-profiles'));
  fs.mkdirSync(folder, { recursive: true });
  const one = await open(saved());
  const { page, cdp, context } = one;
  for (const what of rest[0].split(',')) {
    const [screen, device] = what.split('/');
    await as(one, device);
    await withAccount(one);
    await page.goto(SCREENS[screen]);
    await wait(6_000);
    await page.goto('about:blank');
    // somebody who comes back after a while: what the services remember for a minute is over
    await wait(1_000 * Number(process.env.RULER_AWAY || 0.5));
    const events = [];
    const take = ({ value }) => events.push(...value);
    cdp.on('Tracing.dataCollected', take);
    const done = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok));
    await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'v8.execute', 'blink.user_timing', 'cc', 'gpu', 'blink', '__metadata'], excludedCategories: ['*'] } }); // prettier-ignore
    await page.goto(SCREENS[screen], { waitUntil: 'commit' });
    await wait(4_500);
    await cdp.send('Tracing.end');
    await done;
    cdp.off('Tracing.dataCollected', take);
    fs.writeFileSync(path.join(folder, `${screen}-${device}-opening.json.gz`), zlib.gzipSync(JSON.stringify(events)));
    const words = overTime(events);
    fs.writeFileSync(path.join(folder, `${screen}-${device}-opening.txt`), words);
    // which letters stand there that aren't plain ones, and which fonts gave them
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: 1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'body' });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    const signs = await page.evaluate(() => [...new Set(document.body.innerText)].filter((c) => c.codePointAt(0) > 126).join(' '));
    await cdp.send('CSS.disable');
    await cdp.send('DOM.disable');
    fs.writeFileSync(
      path.join(folder, `${screen}-${device}-fonts.txt`),
      `${signs}\n${fonts.map((f) => `${f.familyName} ${f.postScriptName} ${f.glyphCount}`).join('\n')}\n`,
    );
    console.log(`--- ${what}\n${words.slice(0, 3000)}`);
    // three more, with the names of our own functions: one alone says too little on a machine that isn't alone
    for (const time of [1, 2, 3]) {
      await page.goto('about:blank');
      await wait(500);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
      await cdp.send('Profiler.start');
      await page.goto(SCREENS[screen], { waitUntil: 'commit' });
      await wait(4_500);
      const { profile: got } = await cdp.send('Profiler.stop');
      await cdp.send('Profiler.disable');
      fs.writeFileSync(path.join(folder, `${screen}-${device}-open-${time}.cpuprofile`), JSON.stringify(got));
    }
  }
  await context.close();
}

async function trace() {
  const kept = saved(),
    folder = given('out', path.join(STATE, 'ruler-profiles')),
    seconds = Number(given('rest', '6'));
  fs.mkdirSync(folder, { recursive: true });
  const one = await open(kept);
  const { page, cdp, context } = one;
  for (const what of rest[0].split(',')) {
    const [screen, device] = what.split('/');
    await as(one, device);
    await withAccount(one);
    await page.goto(SCREENS[screen]);
    await wait(12_000);
    const events = [];
    const take = ({ value }) => events.push(...value);
    cdp.on('Tracing.dataCollected', take);
    const done = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok));
    const b0 = browserCpu();
    await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'viz', 'gpu', 'toplevel', 'blink', '__metadata'], excludedCategories: ['*'] } }); // prettier-ignore
    await wait(seconds * 1000);
    const cpu = less(browserCpu(), b0);
    await cdp.send('Tracing.end');
    await done;
    cdp.off('Tracing.dataCollected', take);
    const threads = byThread(events).filter((t) => t.ms > 5);
    const words = [`${what}, ${seconds} s at rest. Processor seconds by process: ${JSON.stringify(cpu)}`, ...threads.map((t) => `${String(t.ms).padStart(6)} ms  ${t.thread} (${t.pid})\n${t.own.map(([name, ms, n]) => `${String(ms).padStart(12)} ms ${String(n).padStart(6)}×  ${name}`).join('\n')}`)].join('\n'); // prettier-ignore
    fs.writeFileSync(path.join(folder, `${screen}-${device}-trace.txt`), words);
    console.log(words.slice(0, 1500));
  }
  await context.close();
}

async function profile() {
  const kept = JSON.parse(fs.readFileSync(KEPT, 'utf8'));
  const [screen, device] = rest[0].split('/');
  const folder = given('out', path.join(STATE, 'ruler-profiles'));
  fs.mkdirSync(folder, { recursive: true });
  const one = await open(kept);
  const { page, cdp, context } = one;
  await as(one, device);
  await withAccount(one);
  await page.goto(SCREENS[screen]);
  await wait(8_000);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  const run = async (name, ms, begin) => {
    await cdp.send('Profiler.start');
    await begin();
    await wait(ms);
    const { profile: got } = await cdp.send('Profiler.stop');
    fs.writeFileSync(path.join(folder, `${screen}-${device}-${name}.cpuprofile`), JSON.stringify(got));
    const { own, whole } = heaviest(got);
    fs.writeFileSync(
      path.join(folder, `${screen}-${device}-${name}.txt`),
      `OWN\n${own.join('\n')}\n\nWITH WHAT IT CALLS\n${whole.join('\n')}\n`,
    );
    console.log(`--- ${name}\n${own.slice(0, 18).join('\n')}\n   with what it calls\n${whole.slice(0, 28).join('\n')}`);
  };
  await run('rest', Number(given('rest', '15')) * 1000, async () => undefined);
  await page.goto('about:blank');
  await run('open', 8_000, () => page.goto(SCREENS[screen], { waitUntil: 'commit' }));
  await context.close();
}

if (command === 'setup') {
  await signup();
  await fill();
  await allow();
} else if (command === 'signup') await signup();
else if (command === 'fill') await fill();
else if (command === 'allow') await allow();
else if (command === 'measure') await measure();
else if (command === 'press') await press();
else if (command === 'price') await price();
else if (command === 'trace') await trace();
else if (command === 'openings') await openings();
else if (command === 'hold') await hold();
else if (command === 'profile') await profile();
else {
  console.error('full-account.mjs setup | measure | press | profile <screen>/<device>');
  process.exitCode = 1;
}
process.exit(process.exitCode ?? 0);
