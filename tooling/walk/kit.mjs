// What a walk's steps may use on GitHub's machine, under the names our beta's testers have.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export const ZONE = 'local-test.invalid';
export const HOST = `app.${ZONE}`;
/** The name a page beside the app has here. */
export const nameHere = (text) => text.replaceAll('.intafaced.com', `.${ZONE}`);
export const PUBLIC = `https://${HOST}`;
export const LONG = 60_000;
export const SIZES = {
  laptop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
};
const noop = () => {};
const fail = (why) => {
  throw new Error(why);
};
export { wait };
/** Filled by machine.mjs before the first step. */
export const here = { sha: null, state: null, exchange: null, door: null, spki: null, out: null };

export const why = (e) =>
  String(e?.message ?? e)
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
export async function settlePage(page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(noop);
  await wait(1000);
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
export const bookLine = ({ orders, positions }) =>
  `the exchange holds ${positions.map((p) => `${p.side} ${p.size} ${p.symbol}`).join(', ') || 'no position'} and ${
    orders
      .slice(0, 6)
      .map((o) => `${o.side} ${o.remaining} ${o.symbol} at ${o.trigger?.price ?? o.trigger?.triggerPrice ?? o.price}`)
      .join(', ') || 'no open order'
  }`;

export function freshTester() {
  const id = `walk${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  return { email: `${id}@local-test.invalid`, handle: id, password: `TEST-${randomBytes(12).toString('base64url')}-9a` };
}
function newestCode(email, purpose) {
  const file = path.join(here.state, 'email-outbox.log');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  const mine = lines.filter((line) => line.includes(`purpose=${purpose} `) && line.includes(` email=${email} `));
  return /\bcode=(\d{6})\b/.exec(mine.at(-1) ?? '')?.[1] ?? null;
}
async function mailedCode(email, purpose, before = null) {
  for (const end = Date.now() + LONG; Date.now() < end; await wait(250)) {
    const code = newestCode(email, purpose);
    if (code && code !== before) return code;
  }
  return fail(`no ${purpose} mail reached the TEST mailbox`);
}

let browser = null;
/** One person's browser at one size. `state` and `credentials` come from another one's keep(). */
export async function openTester({ size = 'laptop', state = null, credentials = [], shotName = (x) => `${size}-${x}.png` } = {}) {
  if (!SIZES[size]) fail(`no screen size ${size}`);
  const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
  browser ??= await chromium.launch({
    channel: 'chromium',
    // Our own addresses don't exist here, however a step puts one together.
    args: [
      '--disable-gpu',
      `--host-resolver-rules=MAP *.${ZONE}:443 ${here.door}, MAP *.intafaced.com 127.0.0.1:1`,
      `--ignore-certificate-errors-spki-list=${here.spki}`,
    ],
  });
  const ctx = await browser.newContext({ ...SIZES[size], ...(state && { storageState: state }) });
  const page = await ctx.newPage();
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
  const cdp = await ctx.newCDPSession(page);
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
    const file = shotName(String(name).replace(/\.png$/, ''));
    if (size === 'laptop') await page.mouse.move(SIZES.laptop.viewport.width / 2, SIZES.laptop.viewport.height - 10);
    await wait(400);
    await page.screenshot({ ...shot, path: path.join(here.out, file) });
    return file;
  };
  return {
    browser,
    ctx,
    page,
    size,
    snap,
    newestCode: async (email, purpose) => newestCode(email, purpose),
    mailedCode,
    settle: () => settlePage(page),
    keep: async () => ({
      credentials: (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials,
      state: await ctx.storageState(),
    }),
    madeWallet: () => wallet,
    wallet: () => wallet,
  };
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
  const fill = (name, value) => field(p, name).fill(value);
  await p.goto(`${PUBLIC}/register`);
  await fill('Email', who.email);
  await btn(p, 'Send me a code').click();
  await fill('The 6 digits', await t.mailedCode(who.email, 'signup-code'));
  await fill('Full name, as on your papers', 'TEST Walk Person');
  await fill('Born: day month year', '01051990');
  for (const list of ['Nationality', 'Country you live in']) await field(p, list).selectOption('DE');
  await p.getByRole('radio', { name: 'No', exact: true }).check();
  await fill('Choose a password', who.password);
  await btn(p, 'Open my account').click();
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
  const asks = p.getByRole('heading', { name: 'New on this browser', exact: true });
  await Promise.race([asks.waitFor(), p.waitForURL((u) => !u.pathname.startsWith('/login'))]).catch(noop);
  if (await asks.isVisible()) await field(p, 'The 6 digits').fill(await t.mailedCode(who.email, 'new-device-code', before));
  await letIn(p, 'after the password');
  await t.settle();
}
/** Waits for the wallet the app makes and the play money it is given. */
export async function getFunded(t) {
  const until = async (what, ask) => {
    for (const end = Date.now() + 2 * LONG; ; await wait(500)) {
      const got = await ask();
      if (got) return got;
      if (Date.now() > end) fail(`${what}; "${(await squash(t.page.locator('body'))).slice(0, 160)}"`);
    }
  };
  const made = await until('no wallet', async () => t.madeWallet());
  await until('no play money for the new wallet', async () => (await venueMoney(made.address).catch(() => 0n)) > 0n);
  return made;
}
/**
 * The two things the app asks a person once, before a first order: may this browser trade, and our fee. Review stands there before the app has
 * asked the exchange about either, so only the exchange's own answer about the fee, the second of the two, says that both are given.
 */
export async function allowTrading(t) {
  let given = false;
  const hears = async (r) => {
    if (new URL(r.url()).pathname.endsWith('/venue/builder-fee-approval') && r.ok())
      given = (units((await r.json().catch(noop))?.value) ?? 0n) > 0n;
  };
  t.page.on('response', hears);
  await t.page.goto(`${PUBLIC}/trade/futures`);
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
/** Somebody else with an account, a wallet and play money of their own, for a walk that needs two people. */
export async function another(size = 'laptop', name = 'second') {
  const who = freshTester();
  const t = await openTester({ size, shotName: (x) => `${name}-${size}-${x}.png` });
  await signUp(t, who);
  const user = (await getFunded(t)).address.toLowerCase();
  await allowTrading(t);
  return Object.assign(t, { who, user });
}
