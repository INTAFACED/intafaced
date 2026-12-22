// World: stack
// Temporary (project-state#5207): opens every open screen as one kind of person and writes down what a person and the
// servers saw. Copied into apps/customer/tests/real-app/ of each side by the workflow; never merged.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, ORIGIN } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { venueForThisFile } from './venue.mjs';

const ROLE = process.env.OPEN_SCREENS_ROLE;
const OUT = process.env.OPEN_SCREENS_OUT;
const PLAN = JSON.parse(readFileSync(process.env.OPEN_SCREENS_PLAN, 'utf8'));
const PRESS_CAP = Number(process.env.OPEN_SCREENS_PRESS_CAP ?? 14);
mkdirSync(path.join(OUT, 'shots'), { recursive: true });

const SIZES = {
  laptop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
};
const out = { role: ROLE, side: process.env.OPEN_SCREENS_SIDE, setup: [], runs: {} };
const save = () => writeFileSync(path.join(OUT, `${ROLE}.json`), JSON.stringify(out));
const why = (e) =>
  String(e?.message ?? e)
    .split('\n')
    .slice(0, 3)
    .join(' ')
    .slice(0, 300);
async function attempt(name, fn) {
  const t = Date.now();
  try {
    const v = await fn();
    out.setup.push({ name, ok: true, ms: Date.now() - t });
    return v;
  } catch (e) {
    out.setup.push({ name, ok: false, ms: Date.now() - t, why: why(e) });
    console.log(`setup ${name}: ${why(e)}`);
    return null;
  } finally {
    save();
  }
}

// ── what a page asked for ────────────────────────────────────────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const cleanPath = (p) =>
  p
    .replace(UUID, ':uuid')
    .replace(/0x[0-9a-f]{8,}/gi, ':hex')
    .replace(/\/\d{3,}(?=\/|$)/g, '/:n');
function listen(page) {
  const bag = { requests: [], console: [], errors: [], ws: [] };
  const state = { bag, open: 0 };
  page.on('response', (res) => {
    const b = state.bag;
    const req = res.request();
    const u = new URL(res.url());
    const type = req.resourceType();
    const status = res.status();
    if (/^(image|font|stylesheet|script|media|document)$/.test(type) && status < 400) return;
    if (type === 'document') return;
    const p = cleanPath(u.pathname);
    const base = { m: req.method(), h: u.origin === ORIGIN || /localhost|127\.0\.0\.1/.test(u.hostname) ? '' : u.hostname, s: status };
    if (/\/trpc\//.test(u.pathname)) {
      const [door, names] = p.split('/trpc/');
      const list = names.split(',');
      res
        .json()
        .then((body) => {
          const parts = Array.isArray(body) ? body : [body];
          list.forEach((n, i) => {
            const err = parts[i]?.error;
            b.requests.push({
              ...base,
              p: `${door}/trpc/${n}`,
              s: err ? (err.data?.httpStatus ?? status) : status,
              c: err ? (err.data?.cause?.code ?? err.data?.intafacedCode ?? err.data?.code ?? 'error') : null,
            });
          });
        })
        .catch(() => list.forEach((n) => b.requests.push({ ...base, p: `${door}/trpc/${n}`, c: null })));
      return;
    }
    const keys = [...new Set(u.searchParams.keys())].sort().join('&');
    const row = { ...base, p: p + (keys ? `?${keys}` : ''), c: null };
    b.requests.push(row);
    if (status >= 400)
      res
        .json()
        .then((body) => {
          row.c = body?.code ?? body?.error?.code ?? body?.error ?? null;
          if (typeof row.c !== 'string') row.c = null;
        })
        .catch(() => {});
  });
  page.on('requestfailed', (req) => {
    const text = req.failure()?.errorText ?? '';
    if (/ERR_ABORTED/.test(text)) return;
    const u = new URL(req.url());
    state.bag.requests.push({
      m: req.method(),
      h: u.hostname.replace(/^(localhost|127\.0\.0\.1)$/, ''),
      p: cleanPath(u.pathname),
      s: 0,
      c: text,
    });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') state.bag.console.push(`${msg.type()}: ${msg.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => state.bag.errors.push(String(e?.message ?? e).slice(0, 400)));
  const channel = (raw) => {
    try {
      const j = JSON.parse(String(raw));
      const row = Array.isArray(j) ? j[0] : j;
      return [row?.op, row?.type, row?.action, row?.channel, row?.topic, row?.event, row?.symbol]
        .filter((x) => typeof x === 'string')
        .join(' ')
        .slice(0, 120);
    } catch {
      return '';
    }
  };
  page.on('websocket', (ws) => {
    const p = cleanPath(new URL(ws.url()).pathname);
    state.bag.ws.push(`open ${p}`);
    ws.on('framesent', (f) => state.bag.ws.push(`sent ${p} ${channel(f.payload)}`));
    ws.on('framereceived', (f) => state.bag.ws.push(`got ${p} ${channel(f.payload)}`));
    ws.on('socketerror', (e) => state.bag.ws.push(`error ${p} ${String(e).slice(0, 80)}`));
  });
  return {
    take() {
      const was = state.bag;
      state.bag = { requests: [], console: [], errors: [], ws: [] };
      return () => ({ ...was, ws: [...new Set(was.ws)] });
    },
  };
}

// ── reading a page ───────────────────────────────────────────────────────────
/** Waits until the page says nothing is loading and its words stayed the same over three readings; false when it never does. */
async function settle(page, cap = 9_000) {
  await page.waitForLoadState('networkidle', { timeout: Math.min(cap, 3_500) }).catch(() => {});
  return page
    .waitForFunction(
      () => {
        const text = document.body?.innerText ?? '';
        const len = text.replace(/[\d.,:%$+−-]/g, '').length;
        const busy =
          /\b(Loading|Reading)(…|\.\.\.)/.test(text) ||
          [...document.querySelectorAll('[aria-busy="true"]')].some((el) => el.checkVisibility?.());
        const was = (window.__openScreens ??= { len: -1, same: 0 });
        was.same = !busy && len > 0 && len === was.len ? was.same + 1 : 0;
        was.len = len;
        if (was.same < 2) return false;
        was.same = 0;
        was.len = -1;
        return true;
      },
      null,
      { polling: 250, timeout: cap },
    )
    .then(
      () => true,
      () => false,
    );
}
const words = (page) =>
  page
    .locator('body')
    .ariaSnapshot({ timeout: 8_000 })
    .catch((e) => `unread: ${why(e)}`);
const where = (page) => {
  const u = new URL(page.url());
  return u.pathname + (u.search ? `?${[...u.searchParams.keys()].sort().join('&')}` : '');
};
const facts = (page) =>
  page
    .evaluate(() => {
      const seen = (el) => el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true });
      const name = (el) =>
        (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.getAttribute('placeholder') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 90);
      return {
        title: document.title,
        h1: [...document.querySelectorAll('h1')].map((e) => e.innerText.trim()).filter(Boolean)[0] ?? '',
        notFound:
          Boolean(document.querySelector('[data-testid="not-found"]')) || /Nothing lives at this address/.test(document.body.innerText),
        notOffered: document.querySelector('[data-not-offered]')?.getAttribute('data-not-offered') ?? null,
        wide: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        links: [...document.querySelectorAll('a[href]')].filter(seen).map((a) => `${name(a)} -> ${a.getAttribute('href')}`),
        controls: [
          ...document.querySelectorAll(
            'button,input,select,textarea,[role=tab],[role=switch],[role=checkbox],[role=radio],[role=combobox],[role=menuitem],[role=option],summary',
          ),
        ]
          .filter(seen)
          .map(
            (e) =>
              `${e.getAttribute('role') ?? e.tagName.toLowerCase()} ${name(e)}${e.disabled || e.getAttribute('aria-disabled') === 'true' ? ' (off)' : ''}`,
          ),
      };
    })
    .catch((e) => ({ unread: why(e), links: [], controls: [] }));

let shotNo = 0;
async function look(page, tap, address, prefix, { full = true } = {}) {
  const take = tap.take();
  take();
  const t = Date.now();
  let opened = null;
  await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch((e) => (opened = why(e)));
  const settled = await settle(page);
  const f = await facts(page);
  const row = { address, at: where(page), opened, settled, ...f };
  if (full) {
    row.words = await words(page);
    row.shot = `${prefix}-${String(++shotNo).padStart(3, '0')}-${
      address
        .replace(/^\//, '')
        .replace(/[^A-Za-z0-9]+/g, '_')
        .slice(0, 50) || 'root'
    }.jpg`;
    await page
      .screenshot({
        path: path.join(OUT, 'shots', row.shot),
        type: 'jpeg',
        quality: 55,
        fullPage: true,
        scale: 'css',
        animations: 'disabled',
        timeout: 12_000,
      })
      .catch((e) => (row.shot = `none: ${why(e)}`));
  }
  Object.assign(row, tap.take()());
  row.ms = Date.now() - t;
  return row;
}

// ── pressing what opens something ────────────────────────────────────────────
// Pressing the eye hides every balance on every later screen, because the choice is kept: the walks press it, this doesn't.
const EYE = /^(hide|show) |^your wallet,|drag /i;
const OPENS = /^(deposit|withdraw|send|convert|transfer|move money|receive|add funds|add money|buy|sell|long|short)$/i;
const NEVER =
  /sign out|log ?out|delete|remove|cancel|close|flatten|reverse|confirm|submit|place|buy|sell|long|short|send|revoke|disconnect|leave|switch|reset|stake|agree|accept|approve|create|start|save|claim|pay\b|turn |enable|disable|freeze|lock|connect|sign|download|export|copy|print|install|verify|request|apply|mark|clear|undo|add |use |make|new |resend|retry|try again|ask|allow/i;
const pressable = (page) =>
  page.evaluate(() => {
    const seen = (el) => el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0;
    const count = {};
    return [...document.querySelectorAll('[role=tab],button,summary,[role=radio],[aria-haspopup]')].filter(seen).flatMap((el) => {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-selected') === 'true') return [];
      if (el.tagName === 'A' || el.type === 'submit') return [];
      const role = el.getAttribute('role') ?? el.tagName.toLowerCase();
      const name = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80);
      const key = `${role}|${name}`;
      count[key] = (count[key] ?? -1) + 1;
      return count[key] === 0 && name ? [{ role, name, inMain: Boolean(el.closest('main')) }] : [];
    });
  });
const hold = (page, { role, name }) =>
  page.evaluateHandle(
    ([r, n]) =>
      [...document.querySelectorAll('[role=tab],button,summary,[role=radio],[aria-haspopup]')].find(
        (el) =>
          el.checkVisibility?.() &&
          (el.getAttribute('role') ?? el.tagName.toLowerCase()) === r &&
          (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 80) === n,
      ) ?? null,
    [role, name],
  );
const plain = (s) => s.replace(/\d[\d.,:]*/g, '#').toLowerCase();
async function press(page, tap, row, pressed) {
  row.presses = [];
  const list = (await pressable(page).catch(() => [])).filter((c) => {
    if (EYE.test(c.name) || (NEVER.test(c.name) && !OPENS.test(c.name))) return false;
    const key = `${c.inMain ? row.address : 'shell'}|${c.role}|${plain(c.name)}`;
    if (pressed.has(key)) return false;
    pressed.add(key);
    return true;
  });
  const perKind = {};
  let done = 0;
  for (const c of list) {
    // Rows of one table press the same thing: three of a kind are enough.
    const kind = `${c.role}|${plain(c.name).replace(/\b[a-z]{2,6}([-/][a-z]{2,5})?\b/g, 'w')}`;
    perKind[kind] = (perKind[kind] ?? 0) + 1;
    if (perKind[kind] > 3 || done >= PRESS_CAP) continue;
    done += 1;
    const before = new Set((await words(page)).split('\n').map((l) => l.trim()));
    tap.take();
    const el = (await hold(page, c).catch(() => null))?.asElement();
    if (!el) {
      row.presses.push({ ...c, gone: true });
      continue;
    }
    const bad = await el.click({ timeout: 2_500 }).then(
      () => null,
      (e) => why(e).slice(0, 120),
    );
    await settle(page, 3_000);
    const after = await words(page);
    const p = {
      ...c,
      bad,
      at: where(page),
      added: after
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !before.has(l))
        .slice(0, 250),
      ...tap.take()(),
    };
    row.presses.push(p);
    const moved = p.at !== row.at;
    if (!moved) {
      await page.keyboard.press('Escape').catch(() => {});
      await settle(page, 1_500);
    }
    if (
      moved ||
      (await page
        .locator('[role=dialog]:visible, [role=alertdialog]:visible')
        .count()
        .catch(() => 0)) > 0
    ) {
      await page.goto(row.address, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await settle(page, 5_000);
    }
  }
}

// ── the people ───────────────────────────────────────────────────────────────
const newTab = async (browser, size, state) => {
  const ctx = await browser.newContext({
    baseURL: ORIGIN,
    ...SIZES[size],
    reducedMotion: 'reduce',
    locale: 'en-GB',
    timezoneId: 'UTC',
    ...(state ? { storageState: state } : {}),
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  return { ctx, page, tap: listen(page) };
};
const CASH = { spot: 'BTC-USDC', perp: 'BTC-PERP' };
async function makeHolder(browser) {
  const viem = await import('./venue.mjs');
  const { fundOnTestChain } = await import('./dex.mjs');
  const { testWalletKey } = await import('./test-wallet.mjs');
  const { signedOnVenue } = await import('./sources.mjs');
  const { setPartner } = await import('./partner.mjs');
  const { ctx, page } = await newTab(browser, 'laptop');
  const who = await signUp(page, 'os');
  await attempt('verified', () => verify(page, who));
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  const order = (from, side, { amount, price }, tif, tag, symbol = CASH.spot) => ({
    kind: 'place_order',
    symbol,
    side,
    type: 'limit',
    amount,
    price,
    timeInForce: tif,
    reduceOnly: false,
    clientOrderKey: `order:${from}:os${tag}${randomBytes(4).toString('hex')}`,
    builderFee: null,
  });
  await attempt('money in the wallet', async () => fundOnTestChain(owner, 'venue'));
  await attempt('money at the venue', async () =>
    expect(await viem.testDeposit(owner, 'USDC', '500', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true),
  );
  await attempt('a bought coin', async () => {
    const seller = `os-${owner.slice(2, 10)}`;
    const from = viem.otherTraderKey(seller).address;
    await viem.testVenue('/test/deposit', {
      account: await viem.venueAccount(from),
      asset: 'BTC',
      amount: '1',
      depositRef: `seed:${seller}:BTC`,
    });
    const rested = await viem.otherTraderRun(seller, order(from.toLowerCase(), 'sell', { amount: '0.002', price: '60100' }, 'GTC', 'ask'));
    expect(rested.accepted, JSON.stringify(rested).slice(0, 200)).toBe(true);
    await signedOnVenue(walletKey, order(owner, 'buy', { amount: '0.002', price: '60100' }, 'IOC', 'buy'));
  });
  await attempt('a resting order', () => signedOnVenue(walletKey, order(owner, 'buy', { amount: '0.001', price: '30000' }, 'GTC', 'rest')));
  await attempt('an open position', async () => {
    await signedOnVenue(walletKey, { kind: 'update_leverage', symbol: CASH.perp, leverageBps: 100_000, marginMode: 'isolated' });
    await signedOnVenue(walletKey, order(owner, 'buy', { amount: '0.001', price: '61000' }, 'IOC', 'long', CASH.perp));
    await expect.poll(async () => (await viem.venueRecord(owner, '/positions')).value.length, { timeout: 20_000 }).toBe(1);
  });
  const session = await api(who);
  await attempt('money at the bank', async () => {
    await setPartner(who, { custody: 'off' });
    const res = await session.post('/api/bank/trpc/testPartner.fund', {
      fundId: `os-${owner.slice(2, 12)}`,
      assetId: 'USDT',
      amount: '50',
    });
    expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
  });
  await attempt('a support request', async () => {
    const res = await session.post('/api/support/trpc/create', {
      category: 'deposit_withdraw',
      subject: 'TEST a request to read',
      body: 'TEST nothing needs an answer.',
      clientRequestId: `os:${owner.slice(2, 12)}`,
    });
    expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(200);
  });
  await ctx.close();
  return { who, walletKey, owner };
}
async function holderTab(browser, size, { who, walletKey }) {
  const { openVenueDesk } = await import('./venue.mjs');
  const { fundOnTestChain: _f, testChain } = await import('./dex.mjs');
  const { installTestWallet } = await import('./test-wallet.mjs');
  const tab = await newTab(browser, size);
  const ok = await attempt(`${size}: wallet connected on the desk`, async () => {
    if (size === 'laptop') return Boolean(await openVenueDesk(tab.page, who, '/trade/futures/BTC-PERP', walletKey));
    await installTestWallet(tab.page, { chainId: 84532, privateKey: walletKey, rpcUrl: testChain().gateUrl });
    await signIn(tab.page, who);
    await tab.page.goto('/money');
    const connect = tab.page.getByRole('button', { name: 'Connect TEST Wallet' }).first();
    await connect.click({ timeout: 15_000 });
    await settle(tab.page);
    return true;
  });
  if (!ok && !/\/(money|trade)/.test(tab.page.url())) await signIn(tab.page, who).catch(() => {});
  return tab;
}

// ── the addresses ────────────────────────────────────────────────────────────
const FILL = {
  ':symbol': 'BTC-USDC',
  ':asset': 'BTC',
  ':pair': 'BTC-USDC',
  ':section': 'authentication',
  ':slug': 'x',
  ':id': '00000000-0000-4000-8000-000000000000',
};
const filled = (p) =>
  p.replace(/\*$/, '').replace(/:[A-Za-z]+\??/g, (k) => FILL[k.replace('?', '')] ?? '00000000-0000-4000-8000-000000000000');
const FROM = {
  '/academy/:slug': ['/learn', /^\/academy\/(?!$)[^/?#]+$/],
  '/agents/:agentId': ['/agents', /^\/agents\/(?!new|connect)[^/?#]+$/],
  '/developers/:section': ['/developers', /^\/developers\/(?!changelog|errors|hosts|idempotency|permissions|status)[^/?#]+$/],
  '/money/activity/:id': ['/money/activity', /^\/money\/activity\/[^/?#]+/],
  '/support/tickets/:ticketId': ['/support/tickets', /^\/support\/tickets\/[^/?#]+/],
  '/trade/orders/:id': ['/trade/orders', /^\/trade\/orders\/[^/?#]+/],
  '/uc/safe/api-keys/:keyId': ['/uc/safe/api-keys', /^\/uc\/safe\/api-keys\/(?!new)[^/?#]+/],
};
async function addresses(page) {
  const open = PLAN.rooms.filter((r) => !r.hidden && (!r.alias || r.listed));
  const list = [];
  for (const r of open) {
    if (!r.path.includes(':') && !r.path.includes('*')) {
      list.push({ room: r.path, address: r.path });
      continue;
    }
    const from = FROM[r.path];
    let found = null;
    if (from) {
      await page.goto(from[0], { waitUntil: 'domcontentloaded' }).catch(() => {});
      await settle(page, 6_000);
      const hrefs = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))).catch(() => []);
      found = hrefs.find((h) => from[1].test(h)) ?? null;
    }
    list.push({ room: r.path, address: found ?? filled(r.path), found: Boolean(found) });
  }
  return list;
}
const LOOKED_FOR = [
  'convert',
  'copy',
  'bot',
  'option',
  'margin',
  'otc',
  'launch',
  'vote',
  'stake',
  'vault',
  'points',
  'invite',
  'reward',
  'p2p',
  'card',
  'agent',
  'learn',
  'academy',
  'fee',
  'withdraw',
  'deposit',
  'api',
  'tax',
  'mining',
  'news',
  'alert',
  'swap',
  'pool',
  'bridge',
  'loan',
  'pay',
  'merchant',
  'security',
  'help',
  'btc',
  'risk',
  'journal',
  'home',
  'money',
  'order',
  'chart',
  'verify',
  'zzz',
];
async function searches(page, tap) {
  const rows = [];
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  await settle(page);
  for (const q of LOOKED_FOR) {
    tap.take();
    await page.keyboard.press('Control+k');
    const box = page.locator('[role=dialog] input:visible, [role=combobox]:visible, input[type=search]:visible').first();
    const bad = await box.fill(q, { timeout: 4_000 }).then(
      () => null,
      (e) => why(e).slice(0, 100),
    );
    await settle(page, 2_500);
    const found = await page
      .evaluate(() =>
        [...document.querySelectorAll('[role=option], [role=dialog] a[href], [role=listbox] a[href]')]
          .filter((e) => e.checkVisibility?.())
          .map(
            (e) =>
              `${(e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 90)} -> ${e.getAttribute('href') ?? e.querySelector('a[href]')?.getAttribute('href') ?? ''}`,
          ),
      )
      .catch(() => []);
    rows.push({ q, bad, found: [...new Set(found)], ...tap.take()() });
    await page.keyboard.press('Escape').catch(() => {});
  }
  return rows;
}

/** Every screen, shared by `tabs` (each its own signed-in context); `pressing` also presses what opens something. */
async function walk(name, tabs, list, { pressing = false, full = true } = {}) {
  const run = (out.runs[name] = { screens: [] });
  // Which tab takes which screen never depends on speed, so both sides press the same things in the same order. Every
  // screen is looked at before anything is pressed: a press may keep a choice that later screens show.
  const mine = (n) => list.filter((_, i) => i % tabs.length === n);
  await Promise.all(
    tabs.map(async ({ page, tap }, n) => {
      for (const item of mine(n)) {
        run.screens.push({ room: item.room, ...(await look(page, tap, item.address, name, { full })) });
        save();
      }
    }),
  );
  if (pressing)
    await Promise.all(
      tabs.map(async ({ page, tap }, n) => {
        const seen = new Set();
        for (const item of mine(n)) {
          const row = run.screens.find((r) => r.room === item.room);
          await page.goto(item.address, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await settle(page, 6_000);
          await press(page, tap, row, seen).catch((e) => (row.pressFailed = why(e)));
          save();
        }
      }),
    );
  const flagged = run.screens.filter((r) => !r.settled || r.opened || r.notFound || r.errors.length);
  console.log(
    `${name}: ${run.screens.length} addresses, ${run.screens.reduce((n, r) => n + (r.presses?.length ?? 0), 0)} presses, ${flagged.length} unsettled, not found or in error`,
  );
  for (const r of flagged.slice(0, 25))
    console.log(
      `  ${r.address} -> ${r.at}${r.settled ? '' : ' unsettled'}${r.notFound ? ' not found' : ''}${r.errors[0] ? ` error: ${r.errors[0].slice(0, 120)}` : ''}`,
    );
}

test.describe.configure({ mode: 'default' });
// The TEST venue is on, as it is for a tester: entering a file stops the last one (world-restore.mjs ownVenueFor).
venueForThisFile(test);

for (const size of ['laptop', 'phone'])
  if (ROLE === `holder-${size}`)
    test(`open screens: a person with money and a position, ${size}`, async ({ browser }) => {
      test.setTimeout(2_400_000);
      const person = await makeHolder(browser);
      const tabs = [await holderTab(browser, size, person), await holderTab(browser, size, person)];
      const list = await addresses(tabs[0].page);
      out.addresses = list;
      if (size === 'laptop') out.runs['holder-search'] = { searches: await searches(tabs[0].page, tabs[0].tap) };
      await walk(ROLE, tabs, list, { pressing: true });
    });

if (ROLE === 'light')
  test('open screens: a new person and a signed-out visitor, laptop and phone', async ({ browser }) => {
    test.setTimeout(2_400_000);
    const first = await newTab(browser, 'laptop');
    const who = await signUp(first.page, 'osn');
    const fresh = async (size) => {
      const tab = await newTab(browser, size);
      await signIn(tab.page, who);
      return tab;
    };
    const list = await addresses(first.page);
    out.addresses = list;
    await walk('out-laptop', [await newTab(browser, 'laptop'), await newTab(browser, 'laptop')], list);
    await walk('out-phone', [await newTab(browser, 'phone'), await newTab(browser, 'phone')], list);
    await walk('new-laptop', [await fresh('laptop'), await fresh('laptop')], list);
    await walk('new-phone', [await fresh('phone'), await fresh('phone')], list);
  });

if (ROLE === 'staff')
  test('open screens: the staff tool, and every old address of the app', async ({ browser }) => {
    test.setTimeout(2_400_000);
    const { ADMIN, founderSignIn } = await import('./admin.mjs');
    const tabs = [];
    for (const key of ['a', 'b']) {
      const ctx = await browser.newContext({
        viewport: SIZES.laptop.viewport,
        reducedMotion: 'reduce',
        locale: 'en-GB',
        timezoneId: 'UTC',
      });
      const page = await ctx.newPage();
      await founderSignIn(page, key, { fresh: true });
      tabs.push({ ctx, page, tap: listen(page) });
    }
    const list = PLAN.staff.map((p) => ({ room: p, address: ADMIN + filled(p.replace(/\[\.*([A-Za-z]+)\]/g, ':$1')) }));
    await walk('staff', tabs, list);
    const first = await newTab(browser, 'laptop');
    const who = await signUp(first.page, 'oso');
    const three = [first];
    for (let i = 0; i < 2; i += 1) {
      const tab = await newTab(browser, 'laptop');
      await signIn(tab.page, who);
      three.push(tab);
    }
    const old = PLAN.rooms.filter((r) => r.hidden || r.alias).map((r) => ({ room: r.path, address: filled(r.path) }));
    await walk('old-addresses', three, old, { full: false });
  });
