// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { nextVenue } from './next-venue.mjs';
import { testDeposit, testVenue } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { openToTrade, expectFront, fillTicket } from './next-front.mjs';

const run = nextVenue('speed-bench');

function watchNet(page) {
  const reqs = [];
  const byReq = new Map();
  const onReq = (r) => {
    const u = new URL(r.url());
    const rec = {
      path: u.pathname,
      search: u.search,
      method: r.method(),
      type: r.resourceType(),
      t0: performance.now(),
      t1: 0,
      st: 0,
      rawBytes: 0,
      cl: 0,
      fail: null,
    };
    byReq.set(r, rec);
    reqs.push(rec);
  };
  const onRes = async (res) => {
    const rec = byReq.get(res.request());
    if (!rec) return;
    rec.st = res.status();
    rec.cl = Number(res.headers()['content-length'] || 0);
    try {
      rec.rawBytes = (await res.body()).length;
    } catch {}
    rec.t1 = performance.now();
  };
  const onFail = (r) => {
    const rec = byReq.get(r);
    if (rec) {
      rec.fail = r.failure()?.errorText || 'fail';
      rec.t1 = performance.now();
    }
  };
  page.on('request', onReq);
  page.on('response', onRes);
  page.on('requestfailed', onFail);
  return () => {
    page.off('request', onReq);
    page.off('response', onRes);
    page.off('requestfailed', onFail);
    const api = reqs.filter((r) => r.path.startsWith('/api/'));
    const rawKB = Math.round(reqs.reduce((s, r) => s + r.rawBytes, 0) / 1024);
    const wireKB = Math.round(reqs.reduce((s, r) => s + (r.cl || r.rawBytes), 0) / 1024);
    const st401 = reqs.filter((r) => r.st === 401).length;
    const aborted = reqs.filter((r) => r.fail && /ABORT/i.test(r.fail)).length;
    const img = reqs.filter((r) => r.type === 'image').length;
    const counts = {};
    for (const r of api) counts[r.path] = (counts[r.path] || 0) + 1;
    const topDupes = Object.entries(counts)
      .filter(([, n]) => n > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    const slowest = [...api]
      .sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0))
      .slice(0, 5)
      .map((r) => `${r.path}(${Math.round(r.t1 - r.t0)}ms,${Math.round(r.rawBytes / 1024)}KB)`);
    return { total: reqs.length, api: api.length, img, rawKB, wireKB, st401, aborted, topDupes, slowest };
  };
}

test('speed benchmark: Mac & Phone, cold, warm, desk, review, switch, cmd+k, 1h asleep', async ({ page, browser }) => {
  test.setTimeout(360_000);
  page.setDefaultTimeout(30_000);

  // Seed an active account with positions, resting orders, and multiple fills
  const privateKey = `0x${randomBytes(32).toString('hex')}`;
  const key = privateKeyToAccount(privateKey);
  const owner = key.address.toLowerCase();
  const venue = await venueNow();
  expect(await testDeposit(owner, 'USDC', '50000', `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
    await signedOnVenue(venue, key, { kind: 'update_leverage', symbol, leverageBps: 50_000, marginMode: 'isolated' });
  }
  // Open positions + resting limit orders + fills to simulate a heavy active account
  let btcStop = '50000';
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
    const book = (await testVenue('/book', { symbol, depth: 5 })).body.value;
    const ask = book?.asks?.[0]?.price ?? (symbol === 'BTC-PERP' ? '100000' : '10000');
    const bid = book?.bids?.[0]?.price ?? (symbol === 'BTC-PERP' ? '10000' : '500');
    const crossPrice = String(Math.ceil(Number(ask) * 1.05));
    const restPrice = String(Math.max(1, Math.floor(Number(bid) * 0.5)));
    if (symbol === 'BTC-PERP') btcStop = String(Math.max(1, Math.floor(Number(bid) * 0.85)));
    for (let i = 0; i < 6; i++) {
      await signedOnVenue(venue, key, {
        kind: 'place_order',
        symbol,
        side: 'buy',
        type: 'limit',
        price: crossPrice,
        amount: symbol === 'BTC-PERP' ? '0.01' : '0.1',
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:bench-open-${symbol}-${i}`,
        builderFee: null,
      });
    }
    for (let i = 0; i < 2; i++) {
      await signedOnVenue(venue, key, {
        kind: 'place_order',
        symbol,
        side: 'buy',
        type: 'limit',
        price: String(Math.max(1, Math.floor(Number(restPrice) * (1 - i * 0.05)))),
        amount: symbol === 'BTC-PERP' ? '0.05' : '0.5',
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: `order:${owner}:bench-limit-${symbol}-${i}`,
        builderFee: null,
      });
    }
  }

  await page.setViewportSize({ width: 1710, height: 980 });
  await openToTrade(page, run.read().listed, privateKey);
  const cdp = await page.context().newCDPSession(page);
  const results = [];
  const record = (name, ms, extra = {}) => {
    results.push({ name, ms: Math.round(ms), ...extra });
    console.log(`BENCH_ROW ${JSON.stringify({ name, ms: Math.round(ms), ...extra })}`);
  };

  // 1. Cold Home (Mac 1710x980)
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  let stop = watchNet(page);
  let t0 = performance.now();
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.glass .door', { timeout: 25_000 });
  const coldHomeShell = performance.now() - t0;
  await page.waitForFunction(
    () => {
      const g = document.querySelector('.glass');
      if (!g) return false;
      const txt = g.innerText;
      return /\$[\d,]+\.\d{2}/.test(txt) && !/Checking your account|Loading…/.test(txt);
    },
    null,
    { timeout: 25_000 },
  );
  const coldHomeLive = performance.now() - t0;
  await page.waitForTimeout(3000);
  record('Mac Cold Home (live + tiles)', coldHomeLive, { shellMs: Math.round(coldHomeShell), ...stop() });

  // 2. Warm Home (Mac 1710x980)
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  stop = watchNet(page);
  t0 = performance.now();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const g = document.querySelector('.glass');
      if (!g) return false;
      const txt = g.innerText;
      return /\$[\d,]+\.\d{2}/.test(txt) && !/Checking your account|Loading…/.test(txt);
    },
    null,
    { timeout: 25_000 },
  );
  const warmHomeLive = performance.now() - t0;
  await page.waitForTimeout(1500);
  record('Mac Warm Home (live + tiles)', warmHomeLive, stop());

  // 3. Home -> Desk + early key 's' (flip to Short) at 50ms
  stop = watchNet(page);
  t0 = performance.now();
  await page.getByRole('button', { name: 'Open the desk' }).click();
  await page.waitForTimeout(50);
  await page.keyboard.press('s');
  await page.waitForSelector('.summit', { timeout: 20_000 });
  const deskMountMs = performance.now() - t0;
  await page.waitForFunction(() => [...document.querySelectorAll('body > div')].every((d) => d.style.zIndex !== '100' || d.hidden), null, {
    timeout: 20_000,
  });
  const deskOverlayGoneMs = performance.now() - t0;
  await page.waitForFunction(
    () => {
      const book = document.querySelectorAll('.summit .level').length > 0;
      const foot = document.querySelector('.summit .foot, .summit footer')?.innerText || '';
      return book && /Live prices/i.test(foot);
    },
    null,
    { timeout: 20_000 },
  );
  const deskLiveMs = performance.now() - t0;
  const shortSelected = await page
    .locator('form[aria-label^="Order for "] button[aria-pressed="true"]')
    .allInnerTexts()
    .then((xs) => xs.some((x) => /Sell|Short/i.test(x)))
    .catch(() => false);
  const deskNet = stop();
  record('Mac Home -> Desk (live + overlay gone)', deskLiveMs, {
    mountMs: Math.round(deskMountMs),
    overlayGoneMs: Math.round(deskOverlayGoneMs),
    earlyKeySurvived: shortSelected,
    ...deskNet,
  });

  // 4. Cold Desk direct load
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  stop = watchNet(page);
  t0 = performance.now();
  await page.goto('/trade/futures', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const book = document.querySelectorAll('.summit .level').length > 0;
      const foot = document.querySelector('.summit .foot, .summit footer')?.innerText || '';
      return book && /Live prices/i.test(foot);
    },
    null,
    { timeout: 25_000 },
  );
  const coldDeskMs = performance.now() - t0;
  await page.waitForTimeout(1500);
  record('Mac Cold Desk (live)', coldDeskMs, stop());

  // 5. Warm Desk reload
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  stop = watchNet(page);
  t0 = performance.now();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const book = document.querySelectorAll('.summit .level').length > 0;
      const foot = document.querySelector('.summit .foot, .summit footer')?.innerText || '';
      return book && /Live prices/i.test(foot);
    },
    null,
    { timeout: 25_000 },
  );
  const warmDeskMs = performance.now() - t0;
  await page.waitForTimeout(1000);
  record('Mac Warm Desk (live)', warmDeskMs, stop());

  // 6. Desk Review (Open trade)
  await fillTicket(page, { market: 'BTC-PERP', side: 'long', size: '0.01', stop: btcStop });
  const submitBtn = page.locator('form[aria-label^="Order for "] button[type="submit"]');
  await expect(submitBtn).toBeEnabled({ timeout: 15_000 });
  stop = watchNet(page);
  t0 = performance.now();
  await submitBtn.click();
  await page.waitForSelector('dialog[open]', { timeout: 15_000 });
  const revDialogMs = performance.now() - t0;
  await page.waitForFunction(() => !!document.querySelector('dialog[open] button.primary:not([disabled])'), null, { timeout: 15_000 });
  const revConfirmMs = performance.now() - t0;
  record('Mac Desk Review (open trade -> Confirm enabled)', revConfirmMs, { dialogMs: Math.round(revDialogMs), ...stop() });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 6b. Desk Cancel Review (click Cancel on first resting order if visible)
  const openOrdersTab = page.getByRole('tab', { name: /Open orders/i }).first();
  if (await openOrdersTab.isVisible().catch(() => false)) {
    await openOrdersTab.click();
    const cancelBtn = page.locator('button', { hasText: /^Cancel$/i }).first();
    if (await cancelBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
      stop = watchNet(page);
      t0 = performance.now();
      await cancelBtn.click();
      await page.waitForSelector('dialog[open]', { timeout: 10_000 });
      await page.waitForFunction(() => !!document.querySelector('dialog[open] button.primary:not([disabled])'), null, { timeout: 10_000 });
      record('Mac Desk Cancel Review (-> Confirm enabled)', performance.now() - t0, stop());
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
  }

  // 7. Desk Market Switch (BTC -> ETH -> BTC)
  const m0 = await page.locator('form[aria-label^="Order for "]').getAttribute('aria-label');
  stop = watchNet(page);
  t0 = performance.now();
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction((p) => document.querySelector('form[aria-label^="Order for "]')?.getAttribute('aria-label') !== p, m0, {
    timeout: 10_000,
  });
  await page.waitForFunction(() => document.querySelectorAll('.summit .level').length > 0, null, { timeout: 10_000 });
  const sw1Ms = performance.now() - t0;
  const sw1Net = stop();
  const m1 = await page.locator('form[aria-label^="Order for "]').getAttribute('aria-label');
  stop = watchNet(page);
  t0 = performance.now();
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction((p) => document.querySelector('form[aria-label^="Order for "]')?.getAttribute('aria-label') !== p, m1, {
    timeout: 10_000,
  });
  await page.waitForFunction(() => document.querySelectorAll('.summit .level').length > 0, null, { timeout: 10_000 });
  const sw2Ms = performance.now() - t0;
  record('Mac Desk Switch (first)', sw1Ms, sw1Net);
  record('Mac Desk Switch (return)', sw2Ms, stop());

  // 8. Cmd+K Open + Type Trade
  t0 = performance.now();
  await page.keyboard.press('Control+k');
  await page.waitForSelector('dialog[open] input', { timeout: 10_000 });
  const cmdOpenMs = performance.now() - t0;
  const t1 = performance.now();
  await page.keyboard.type('buy 100 btc');
  await page.waitForFunction(
    () =>
      /BTC/i.test(document.querySelector('dialog[open]')?.innerText || '') &&
      /100/.test(document.querySelector('dialog[open]')?.innerText || ''),
    null,
    { timeout: 10_000 },
  );
  record('Mac Cmd+K (open + type trade)', cmdOpenMs + (performance.now() - t1), { openMs: Math.round(cmdOpenMs) });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 9. After 1 Hour Asleep (Mac Desk)
  stop = watchNet(page);
  const wakeRes = page.waitForResponse((r) => /\/api\/v1\/(together|venue\/positions|venue\/account)/.test(r.url()) && r.status() === 200, {
    timeout: 20_000,
  });
  await page.evaluate(async () => {
    const origNow = Date.now;
    let shift = 0;
    Date.now = () => origNow() + shift;
    let hidden = false;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 100));
    shift = 3_600_000;
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  t0 = performance.now();
  await wakeRes.catch(() => null);
  await page.waitForFunction(() => /Live prices/i.test(document.querySelector('.summit .foot, .summit footer')?.innerText || ''), null, {
    timeout: 20_000,
  });
  const wakeMs = performance.now() - t0;
  await page.waitForTimeout(1200);
  record('Mac Desk Wake (after 1h asleep)', wakeMs, stop());

  // 10. Phone (393x852, mobile, touch, DPR 3)
  const phoneCtx = await browser.newContext({
    viewport: { width: 393, height: 852 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    storageState: await page.context().storageState(),
  });
  try {
    const phone = await phoneCtx.newPage();
    const pCdp = await phoneCtx.newCDPSession(phone);
    await pCdp.send('Network.clearBrowserCache');
    await pCdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    stop = watchNet(phone);
    t0 = performance.now();
    await phone.goto('/home', { waitUntil: 'domcontentloaded' });
    await expectFront(phone, 'next');
    await phone.waitForFunction(
      () => {
        const t = document.body.innerText;
        return /\$[\d,]+\.\d{2}/.test(t) && !/Checking your account|Loading…/.test(t);
      },
      null,
      { timeout: 25_000 },
    );
    const phoneColdMs = performance.now() - t0;
    await phone.waitForTimeout(2000);
    record('Phone Cold Home (live)', phoneColdMs, stop());

    await pCdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    stop = watchNet(phone);
    t0 = performance.now();
    await phone.reload({ waitUntil: 'domcontentloaded' });
    await phone.waitForFunction(
      () => {
        const t = document.body.innerText;
        return /\$[\d,]+\.\d{2}/.test(t) && !/Checking your account|Loading…/.test(t);
      },
      null,
      { timeout: 25_000 },
    );
    const phoneWarmMs = performance.now() - t0;
    await phone.waitForTimeout(1000);
    record('Phone Warm Home (live)', phoneWarmMs, stop());

    // 10b. Phone Tab Switches (Markets, Money/Activity)
    for (const tabName of ['Markets', 'Money', 'Home']) {
      const tabBtn = phone.getByRole('button', { name: new RegExp(`^${tabName}$`, 'i') }).first();
      if (await tabBtn.isVisible().catch(() => false)) {
        stop = watchNet(phone);
        t0 = performance.now();
        await tabBtn.click();
        await phone.waitForTimeout(50);
        record(`Phone Tab -> ${tabName}`, performance.now() - t0, stop());
      }
    }

    // 10c. Phone Wake after 1h asleep
    stop = watchNet(phone);
    const pWakeRes = phone.waitForResponse(
      (r) => /\/api\/v1\/(together|venue\/positions|venue\/account)/.test(r.url()) && r.status() === 200,
      {
        timeout: 20_000,
      },
    );
    await phone.evaluate(async () => {
      const origNow = Date.now;
      let shift = 0;
      Date.now = () => origNow() + shift;
      let hidden = false;
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((r) => setTimeout(r, 100));
      shift = 3_600_000;
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    t0 = performance.now();
    await pWakeRes.catch(() => null);
    await phone.waitForFunction(
      () => /\$[\d,]+\.\d{2}/.test(document.body.innerText) && !/Checking your account|Loading…/.test(document.body.innerText),
      null,
      {
        timeout: 20_000,
      },
    );
    const pWakeMs = performance.now() - t0;
    await phone.waitForTimeout(1000);
    record('Phone Wake (after 1h asleep)', pWakeMs, stop());
  } finally {
    await phoneCtx.close();
  }

  console.log('\n=== SPEED BENCHMARK SUMMARY ===');
  for (const r of results)
    console.log(
      `${r.name.padEnd(46)} ${String(r.ms).padStart(6)} ms  reqs=${r.total ?? '-'} api=${r.api ?? '-'} raw=${r.rawKB ?? '-'}KB wire=${r.wireKB ?? '-'}KB 401=${r.st401 ?? 0} abort=${r.aborted ?? 0}`,
    );
});
