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
// The beta build (INTAFACED_BETA_VOLT_ONLY=1): the board, and the sheet its Verification row opens, in each world.
for (const size of [1440, 390]) {
  for (const world of ['trading', 'new', 'empty']) {
    const { page, errors, close } = await open(size, world);
    const sheet = page.getByRole('dialog');
    const name = (what) => 'beta-' + what + '-' + world + '-' + size;
    await shot(page, name('board'), true);
    const press = async () => {
      await page.getByTestId('p2p-verification').click();
      await sheet.waitFor({ timeout: 5000 });
      await settle(page);
    };
    await step(size, world + ': the Verification row opens its sheet', async () => {
      await press();
      await shot(page, name('sheet'));
      await sheet.getByRole('textbox', { name: 'Offer ID' }).scrollIntoViewIfNeeded();
      await shot(page, name('sheet-end'));
      const links = await sheet.getByRole('link').evaluateAll((all) => all.map((a) => [a.getAttribute('href'), a.textContent]));
      const wide = await sheet.evaluate((el) => el.scrollWidth - el.clientWidth);
      if (wide > 1) throw new Error('the sheet scrolls sideways by ' + wide);
      return { links, text: (await sheet.innerText()).replace(/\s+/g, ' ') };
    });
    await step(size, world + ': a bad offer ID is refused in words', async () => {
      await sheet.getByRole('textbox', { name: 'Offer ID' }).fill('nope');
      await sheet.getByRole('textbox', { name: 'Offer ID' }).press('Enter');
      await sheet.getByText('Enter a valid offer ID.').waitFor({ timeout: 3000 });
      await shot(page, name('bad-id'));
      return true;
    });
    if (world === 'trading')
      await step(size, 'an offer ID opens that offer', async () => {
        const id = await page.locator('[data-offer-id]').first().getAttribute('data-offer-id');
        await sheet.getByRole('textbox', { name: 'Offer ID' }).fill(id);
        await sheet.getByRole('textbox', { name: 'Offer ID' }).press('Enter');
        await sheet.getByTestId('take-offer').waitFor({ timeout: 8000 });
        await settle(page);
        await shot(page, name('opened'));
        await sheet.getByRole('button', { name: 'Close', exact: true }).first().click();
        await page.waitForTimeout(300);
        if (await sheet.count()) throw new Error('the offer did not close');
        return page.url();
      });
    else await sheet.getByRole('button', { name: 'Close', exact: true }).first().click();
    for (const [words, want] of [['Deposit from your wallet', '/wallet/venue'], ['Convert what you hold', '/trade/convert'], ['Identity verification', '/verification']])
      await step(size, world + ': ' + words, async () => {
        await press();
        await sheet.getByRole('link', { name: new RegExp(words) }).click();
        await settle(page);
        const landed = new URL(page.url()).pathname;
        await page.goto(ORIGIN + '/p2p');
        await page.getByTestId('p2p-verification').waitFor({ timeout: 30000 });
        await settle(page);
        if (landed !== want) throw new Error('landed on ' + landed + ', not ' + want);
        return landed;
      });
    report.push({ size, what: world + ' page errors', ok: errors.length === 0, seen: errors });
    await close();
  }
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report.filter((r) => !r.ok), null, 1));
await browser.close();
server.close();
