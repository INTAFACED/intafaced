// Pictures and presses of /p2p in the built Customer app, served with the look gate's TEST world. Run from the repository root.
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const ROOT = process.cwd();
const OUT = resolve(process.argv[2] ?? 'p2p-pictures');
mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const { fixtureAnswer, VIEW } = await import(pathToFileURL(join(ROOT, 'tooling/ci/look-gate/fixture-answer.mjs')).href);
const NOW = Date.parse('2026-10-21T12:00:00Z');
const DIST = join(ROOT, 'apps/customer/dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let file = join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const ORIGIN = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();
const report = [];
const ok = (data) => ({ status: 200, json: { result: { data } } });
const WORLDS = {
  trading: {},
  empty: { 'offers.page': () => ok({ offers: [], nextCursor: null }), 'trades.page': () => ok({ trades: [], nextCursor: null, counts: { in_progress: 0, in_dispute: 0, completed: 0, cancelled: 0 } }) },
  new: { 'access.eligibility': () => ok({ checks: [{ id: 'verification', state: 'not_met', reason: 'verification.required', fix: '/verification' }, { id: 'contact', state: 'met', reason: 'contact.email_confirmed', fix: null }, { id: 'jurisdiction', state: 'met', reason: 'jurisdiction.allowed', fix: null }, { id: 'deposit', state: 'met', reason: 'deposit.none_for_takers', fix: null }], canTake: false }) },
};
const SIZES = { 1440: { viewport: { width: 1440, height: 900 } }, 390: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } };
async function open(size, world, path = '/p2p') {
  const context = await browser.newContext({ ...SIZES[size], reducedMotion: 'reduce', timezoneId: 'UTC', locale: 'en-GB', acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  const refused = new Set();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  page.on('console', (m) => m.type() === 'error' && !/503/.test(m.text()) && errors.push(m.text().slice(0, 300)));
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(([key, view]) => localStorage.getItem(key) ?? localStorage.setItem(key, JSON.stringify(view)), ['intafaced.customer.view.v1', VIEW]);
  await page.route('**/api/**', (route) => {
    const r = route.request();
    const proc = /\/api\/p2p\/trpc\/([^?]+)/.exec(r.url())?.[1];
    const answer = WORLDS[world][proc]?.() ?? fixtureAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: NOW });
    if (!answer) refused.add(new URL(r.url()).pathname);
    return route.fulfill({ status: answer?.status ?? 503, contentType: 'application/json', body: JSON.stringify(answer?.json ?? { code: 'look_gate.no_services', message: 'No services here.' }) });
  });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close());
  await page.goto(ORIGIN + path);
  await settle(page);
  // The loading skeleton can outlast settle(): wait for the room itself, and report it when it never comes.
  await step(size, world + ' room drawn', async () => {
    const from = Date.now();
    await page.getByTestId('pay-filters').or(page.getByText('No offers right now', { exact: true })).first().waitFor({ timeout: 30000 });
    await settle(page);
    return { waitedMs: Date.now() - from };
  });
  return { page, errors, refused, close: () => context.close() };
}
const settle = async (page) => {
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(400);
};
async function shot(page, name, whole = false) {
  if (whole) {
    const size = page.viewportSize();
    for (let i = 0; i < 4; i++) {
      const tall = await page.evaluate(() => {
        let most = document.documentElement.scrollHeight;
        for (const el of document.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) most = Math.max(most, window.innerHeight + el.scrollHeight - el.clientHeight);
        return most;
      });
      if (tall <= page.viewportSize().height) break;
      await page.setViewportSize({ width: size.width, height: tall });
      await page.waitForTimeout(250);
    }
    await page.screenshot({ path: join(OUT, name + '.png') });
    await page.setViewportSize(size);
  } else await page.screenshot({ path: join(OUT, name + '.png') });
}
async function step(size, what, run) {
  try {
    const seen = await run();
    report.push({ size, what, ok: true, seen });
  } catch (e) {
    report.push({ size, what, ok: false, error: String(e.message).slice(0, 500) });
  }
}
for (const size of [1440, 390]) {
  const { page, errors, refused, close } = await open(size, 'trading');
  const sheet = page.getByRole('dialog');
  const wide = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: innerWidth }));
  report.push({ size, what: 'sideways overflow', ok: wide.page <= wide.view, seen: wide });
  await shot(page, 'p2p-' + size, true);
  const shut = async () => {
    if (await sheet.count()) await sheet.getByRole('button', { name: 'Close', exact: true }).first().click();
    await page.waitForTimeout(200);
  };
  for (const pick of ['Asset', 'Fiat', 'Payment method', ...(size === 1440 ? ['Amount in fiat', 'Sort'] : [])])
    await step(size, 'pick ' + pick, async () => {
      await page.getByTestId('pay-filters').getByRole('button', { name: new RegExp('^' + pick) }).click();
      await sheet.waitFor({ timeout: 5000 });
      await settle(page);
      await shot(page, 'pick-' + pick.replaceAll(' ', '-').toLowerCase() + '-' + size);
      const text = (await sheet.innerText()).replace(/\s+/g, ' ').slice(0, 300);
      await shut();
      return text;
    });
  const rows = page.getByTestId('p2p-offer-row');
  await step(size, 'I want to sell', async () => {
    await page.getByRole('button', { name: 'I want to sell' }).click();
    await settle(page);
    const n = await rows.count();
    await shot(page, 'sell-' + size);
    await page.getByRole('button', { name: 'I want to buy' }).click();
    await settle(page);
    return { sell: n, buy: await rows.count() };
  });
  await step(size, 'choose a payment method applies at once', async () => {
    await page.getByTestId('pay-filters').getByRole('button', { name: /^Payment method/ }).click();
    await sheet.getByRole('button', { name: 'GoPay', exact: true }).click();
    await settle(page);
    const n = await rows.count();
    await page.getByTestId('pay-filters').getByRole('button', { name: /^Payment method/ }).click();
    await sheet.getByRole('button', { name: 'Any', exact: true }).click();
    await settle(page);
    return { gopay: n, any: await rows.count(), sheets: await sheet.count() };
  });
  await step(size, 'Refresh', async () => {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await settle(page);
    return await rows.count();
  });
  await step(size, 'open an offer', async () => {
    if (size === 1440) await rows.first().getByRole('button').first().click();
    else await rows.first().getByRole('button').first().click();
    await sheet.waitFor({ timeout: 5000 });
    await settle(page);
    await shot(page, 'offer-blank-' + size);
    await sheet.getByTestId('take-fiat-amount').fill('1000000');
    await sheet.getByTestId('take-fiat-amount').evaluate((box) => box.blur());
    await page.waitForTimeout(900);
    await settle(page);
    await shot(page, 'offer-' + size);
    for (const [name, open] of [['escrow', sheet.getByTestId('take-escrow-open')], ['safe', sheet.getByText('Stay safe', { exact: true })], ['coin', sheet.getByText('Amount in USDC', { exact: true })], ['quote', sheet.getByText('Quote details', { exact: true })]]) {
      await open.click();
      await page.waitForTimeout(250);
      await open.scrollIntoViewIfNeeded();
      await shot(page, 'offer-' + name + '-' + size);
      if (name !== 'escrow') await open.click();
    }
    report.push({ size, what: 'the key after an amount', ok: await sheet.getByTestId('take-review').isEnabled(), seen: await sheet.getByTestId('take-review').innerText() });
    const text = (await sheet.innerText()).replace(/\s+/g, ' ').slice(0, 1800);
    await sheet.getByText('More about this offer', { exact: true }).click();
    await settle(page);
    await sheet.getByText('More about this offer', { exact: true }).scrollIntoViewIfNeeded();
    await shot(page, 'offer-more-' + size);
    const address = page.url();
    await shut();
    return { text, address, after: page.url(), sheets: await sheet.count() };
  });
  if (size === 390)
    await step(size, 'Your orders tab', async () => {
      await page.getByRole('tab', { name: 'Your orders' }).or(page.getByRole('button', { name: 'Your orders', exact: true })).first().click();
      await settle(page);
      await shot(page, 'orders-' + size, true);
      return true;
    });
  for (const tab of ['Disputed', 'Completed', 'Cancelled', 'Active'])
    await step(size, 'orders ' + tab, async () => {
      await page.getByTestId('order-filters').getByRole('button', { name: new RegExp('^' + tab) }).click();
      await settle(page);
      return await page.locator('[data-order]').count();
    });
  await step(size, 'Export CSV', async () => {
    await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
    await settle(page);
    await shot(page, 'export-pressed-' + size);
    return (await page.locator('main').innerText()).slice(-300);
  });
  await step(size, 'an order opens', async () => {
    await page.locator('[data-order]').first().locator('xpath=ancestor-or-self::a | descendant-or-self::a').first().click();
    await settle(page);
    const at = page.url();
    await page.goBack();
    await settle(page);
    return at;
  });
  if (size === 390)
    await step(size, 'back to Offers', async () => {
      await page.getByRole('tab', { name: 'Offers' }).or(page.getByRole('button', { name: 'Offers', exact: true })).first().click();
      return true;
    });
  await step(size, 'Verification row', async () => {
    await page.getByTestId('p2p-verification').click();
    await settle(page);
    await shot(page, 'access-' + size, true);
    return page.url();
  });
  report.push({ size, what: 'page errors', ok: errors.length === 0, seen: errors });
  report.push({ size, what: 'reads with no TEST answer', ok: true, seen: [...refused] });
  await close();
  for (const world of ['empty', 'new']) {
    const one = await open(size, world);
    await shot(one.page, world + '-' + size, true);
    if (world === 'new')
      await step(size, 'new person opens an offer', async () => {
        await one.page.getByTestId('p2p-offer-row').first().getByRole('button').first().click();
        await settle(one.page);
        await shot(one.page, 'offer-new-' + size);
        return (await one.page.getByRole('dialog').innerText()).replace(/\s+/g, ' ').slice(0, 600);
      });
    report.push({ size, what: world + ' page errors', ok: one.errors.length === 0, seen: one.errors });
    await one.close();
  }
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report.filter((r) => !r.ok), null, 1));
await browser.close();
server.close();
