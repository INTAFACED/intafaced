// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { nextVenue } from './next-venue.mjs';
import { answersOf, asksOf } from './gathered.mjs';
import { testDeposit, testVenue, testVenueMinuteHasRoom } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { openToTrade, readyToTrade, fillTicket, allowStops, theTrade } from './next-front.mjs';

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
    return {
      total: reqs.length,
      api: api.length,
      img,
      rawKB,
      wireKB,
      st401,
      aborted,
      topDupes,
      slowest,
    };
  };
}

test('speed benchmark: Desktop & Phone, cold, warm, desk, review, switch, cmd+k, 1h asleep', async ({ page }) => {
  test.setTimeout(360_000);
  page.setDefaultTimeout(30_000);

  // Seed an active account with positions, resting orders, and multiple fills
  const privateKey = `0x${randomBytes(32).toString('hex')}`;
  const key = privateKeyToAccount(privateKey);
  const owner = key.address.toLowerCase();
  const venue = await venueNow();
  expect(await testDeposit(owner, 'USDC', '50000', `${venue.chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
    await signedOnVenue(venue, key, {
      kind: 'update_leverage',
      symbol,
      leverageBps: 50_000,
      marginMode: 'isolated',
    });
  }
  // Open positions + resting limit orders + fills to simulate a heavy active account
  let btcStop;
  const fraction = (amount, pct, up = false) => {
    const [units, sub = ''] = amount.split('.');
    const scale = 100n * 10n ** BigInt(sub.length);
    return String((BigInt(units + sub) * pct + (up ? scale - 1n : 0n)) / scale);
  };
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
    const book = (await testVenue('/book', { symbol, depth: 5 })).body.value;
    const ask = book.asks[0].price;
    const bid = book.bids[0].price;
    const crossPrice = fraction(ask, 105n, true);
    const restPrice = fraction(bid, 50n);
    if (symbol === 'BTC-PERP') btcStop = fraction(bid, 85n);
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
        price: fraction(restPrice, i ? 95n : 100n),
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

  const failures = [];
  const listen = (label) =>
    page.evaluate((name) => {
      const room = name.split(' ').at(-1);
      const inRoom = ['Home', 'Activity', 'Markets', 'Money'].includes(room);
      const ready = () => {
        if (inRoom) {
          const panel = [...document.querySelectorAll('.ph .' + room.toLowerCase() + ',.glass .' + room.toLowerCase())].find(
            (p) => p.getClientRects().length,
          );
          if (!panel) return false;
          const words = panel.innerText;
          if (room === 'Home')
            return /BTC|Bitcoin/.test(words) && /\$[\d,]+\.\d{2}/.test(words) && !/Checking your account|Loading…/.test(words);
          if (room === 'Activity') return /BTC|Bitcoin|ETH|Ethereum|trade|order/i.test(words);
          if (room === 'Money') return /\$[\d,]+/.test(words);
          return /BTC|Bitcoin/.test(words);
        }
        if (name === 'desk')
          return (
            !!document.querySelector('.summit .ticket .side .short[aria-pressed="true"]') &&
            !!document.querySelector('.summit .level') &&
            /Live prices/.test(document.querySelector('.summit .foot')?.textContent || '') &&
            [...document.querySelectorAll('body > div')].every((d) => d.style.zIndex !== '100' || d.hidden)
          );
        if (name === 'Reopen wallet after reload')
          return !!document.querySelector('.ticket form .orderAction button[type="submit"]:enabled');
        if (name === 'Review to Confirm enabled')
          return [...document.querySelectorAll('dialog.review .confirmFoot button')].some((b) =>
            b.textContent.trim().startsWith('Confirm '),
          );
        return false;
      };
      const measure = (window.pressedNow = { started: 0 });
      const watch = () => {
        if (window.pressedNow !== measure || performance.now() - measure.started > 10000) return;
        if (!ready()) return requestAnimationFrame(watch);
        measure.seen = Math.round(performance.now() - measure.started);
        requestAnimationFrame(() => {
          if (ready()) measure.nextFrame = Math.round(performance.now() - measure.started);
        });
      };
      const start = (e) => {
        if (window.pressedNow !== measure || measure.started) return;
        measure.started = e.timeStamp;
        measure.type = e.type;
        if (inRoom || ['desk', 'Reopen wallet after reload', 'Review to Confirm enabled'].includes(name)) requestAnimationFrame(watch);
      };
      for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, start, { capture: true, once: true, passive: true });
    }, label);
  const readPress = async (name) => {
    const event = await page.evaluate(() => {
      const e = window.pressedNow;
      if (!e?.started) return null;
      const long = performance
        .getEntriesByType('long-animation-frame')
        .filter((f) => f.startTime + f.duration > e.started)
        .sort((a, b) => b.duration - a.duration)[0];
      return [
        e.type,
        Math.round(performance.now() - e.started),
        e.seen,
        e.nextFrame,
        long
          ? [
              long.duration,
              long.scripts.reduce((n, s) => n + s.duration, 0),
              long.styleAndLayoutStart ? long.startTime + long.duration - long.styleAndLayoutStart : 0,
            ].map(Math.round)
          : null,
      ];
    });
    if (event) console.log('BROWSER_PRESS', JSON.stringify([name, ...event]));
  };
  const time = async (name, action) => {
    await listen(name);
    const start = performance.now();
    try {
      await action();
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      record(name, performance.now() - start);
      await readPress(name);
    } catch (error) {
      failures.push(name);
      console.log('NO_RESULT', name, error.name, error.message.split('\n')[0]);
    }
  };
  const ticket = page.locator('.ticket form').first();
  const shortcut = async (key, selector) => {
    await page.keyboard.press(key);
    await ticket.locator(selector).waitFor({ state: 'visible', timeout: 4000 });
  };
  const book = () =>
    page.waitForFunction(
      () => document.querySelector('.summit .level') && /Live prices/i.test(document.querySelector('.summit .foot')?.innerText || ''),
      null,
      { timeout: 15000 },
    );
  const home = () =>
    page.waitForFunction(
      () => {
        const t = document.querySelector('.home')?.innerText || '';
        return /\$[\d,]+\.\d{2}/.test(t) && !/Checking your account|Loading…/.test(t) && /BTC|Bitcoin/.test(t);
      },
      null,
      { timeout: 15000 },
    );
  const rooms = async (device) => {
    for (const room of ['Markets', 'Money', 'Activity', 'Home']) {
      await time(device + ' ' + room, async () => {
        await page
          .locator('nav.rail,nav.rooms')
          .locator('button')
          .filter({ has: page.locator('small', { hasText: new RegExp('^' + room + '$') }) })
          .click({ timeout: 4000 });
        const panel = page.locator('.' + room.toLowerCase() + ':visible').first();
        await panel.waitFor({ state: 'visible', timeout: 6000 });
        if (room === 'Home') await home();
        if (room === 'Markets') await expect(panel).toContainText(/BTC|Bitcoin/, { timeout: 6000 });
        if (room === 'Money') await expect(panel).toContainText(/\$[\d,]+/, { timeout: 6000 });
        if (room === 'Activity') await expect(panel).toContainText(/BTC|Bitcoin|ETH|Ethereum|trade|order/i, { timeout: 6000 });
      });
    }
  };
  const wake = async (device, ready) => {
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: true,
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await time(device + ' simulated 1h wake', async () => {
      const fresh = page.waitForRequest((r) => /\/api\/v1\/(together|venue\/positions|venue\/account)/.test(r.url()), { timeout: 12000 });
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 3600000;
        Reflect.deleteProperty(document, 'hidden');
        Reflect.deleteProperty(document, 'visibilityState');
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const response = await (await fresh).response();
      expect(response?.status()).toBe(200);
      await ready();
    });
  };

  await time('Sell shortcut', () => shortcut('s', '.side .short[aria-pressed="true"]'));
  await time('Buy shortcut', () => shortcut('b', '.side .long[aria-pressed="true"]'));
  await time('Set limit', async () => {
    await ticket.getByRole('button', { name: 'limit', exact: true }).click();
    await ticket.locator('[data-label="Limit price"] input').waitFor({ state: 'visible', timeout: 3000 });
  });
  await time('Set market', async () => {
    await ticket.getByRole('button', { name: 'market', exact: true }).click();
    await ticket.locator('[data-label="Limit price"] input').waitFor({ state: 'hidden', timeout: 3000 });
  });
  const initial = await ticket.getAttribute('aria-label');
  for (const arrow of ['ArrowDown', 'ArrowUp']) {
    await time(arrow, async () => {
      const from = await ticket.getAttribute('aria-label');
      await page.keyboard.press(arrow);
      await expect(ticket).not.toHaveAttribute('aria-label', from, {
        timeout: 3500,
      });
      if (arrow === 'ArrowUp') await expect(ticket).toHaveAttribute('aria-label', initial);
      await book();
    });
  }
  await time('Search', async () => {
    await page.keyboard.press('Control+k');
    await page.locator('dialog[open] input').first().waitFor({ state: 'visible', timeout: 3000 });
  });
  await time('Type trade', async () => {
    await page.keyboard.type('buy 100 btc');
    await expect(page.locator('dialog[open]').first()).toContainText(/BTC/i, {
      timeout: 3500,
    });
    await expect(page.locator('dialog[open]').first()).toContainText(/100/, {
      timeout: 3500,
    });
  });
  await page.keyboard.press('Escape');
  await time('Review setup', async () => {
    await fillTicket(page, {
      market: 'BTC-PERP',
      side: 'long',
      size: '0.01',
      stop: btcStop,
    });
    await allowStops(theTrade(page));
    await expect(theTrade(page).button).toBeEnabled({ timeout: 12000 });
  });
  if (!failures.includes('Review setup')) {
    await time('Review to Confirm enabled', async () => {
      const start = performance.now();
      await theTrade(page).button.click();
      const confirm = page.locator('dialog.review .confirmFoot').getByRole('button', { name: /^Confirm / });
      await confirm.waitFor({ state: 'visible', timeout: 10000 });
      record('Review visible', performance.now() - start);
      await readPress('Review visible');
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('dialog.review .confirmFoot button:enabled')].some((b) =>
            b.textContent.trim().startsWith('Confirm '),
          ),
        null,
        { timeout: 10000 },
      );
      await expect(confirm).toBeEnabled({ timeout: 10000 });
    });
    await time('Dismiss review', async () => {
      await page.keyboard.press('Escape');
      await page.locator('dialog.review').waitFor({ state: 'hidden', timeout: 4000 });
    });
  }
  // 1. Cold Home (Desktop 1710x980)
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
  record('Desktop Cold Home (live + tiles)', coldHomeLive, {
    shellMs: Math.round(coldHomeShell),
    ...stop(),
  });

  // 2. Warm Home (Desktop 1710x980)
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
  record('Desktop Warm Home (live + tiles)', warmHomeLive, stop());

  // 3. Home -> Desk + early key 's' (flip to Short) immediately
  await listen('desk');
  stop = watchNet(page);
  t0 = performance.now();
  await page.getByRole('button', { name: 'Open the desk' }).click();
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
  await readPress('Open desk with live prices');
  await page.locator('.ticket .side [aria-pressed=true]').first().waitFor({ state: 'visible' });
  const shortSelected = await page
    .locator('form[aria-label^="Order for "] button[aria-pressed="true"]')
    .allInnerTexts()
    .then((xs) => xs.some((x) => /Sell|Short/i.test(x)))
    .catch(() => false);
  const deskNet = stop();
  record('Desktop Home -> Desk (live + overlay gone)', deskLiveMs, {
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
  record('Desktop Cold Desk (live)', coldDeskMs, stop());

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
  record('Desktop Warm Desk (live)', warmDeskMs, stop());

  await testVenueMinuteHasRoom();
  await time('Reopen wallet after reload', async () => {
    const seen = [];
    await page.evaluate(() => {
      const log = (window.permissionTrace = []);
      const state = () => {
        const button = document.querySelector('.ticket form .orderAction .cta');
        if (!button) return 'absent';
        const action = [
          'Open your wallet',
          'Allow trading',
          'Waiting for your wallet',
          'Choose your wallet',
          'Review',
          'Agree to the fee',
        ].find((word) => button.textContent.startsWith(word));
        return [
          action || 'other',
          button.hasAttribute('data-fresh'),
          button.disabled,
          document.querySelectorAll('dialog[open]').length,
        ].join('/');
      };
      let last;
      const report = () => {
        const next = state();
        if (last !== next && log.length < 45) log.push(next);
        last = next;
      };
      report();
      new MutationObserver(report).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['aria-disabled', 'disabled', 'open'],
      });
      for (const kind of ['pointerdown', 'click'])
        document.addEventListener(kind, (e) => log.push([kind, !!e.target.closest('.ticket form .orderAction .cta'), state()]), true);
    });
    const asked = (req) => {
      if (req.method() === 'POST') seen.push(['post', new URL(req.url()).pathname.includes('session')]);
    };
    page.on('request', asked);
    const observe = (res) => {
      const path = new URL(res.url()).pathname;
      if (res.request().method() === 'POST' && path.startsWith('/api/v1/venue/'))
        seen.push([path.includes('session') ? 'session' : 'other', res.status()]);
    };
    page.on('response', observe);
    try {
      // Wait for this document's session answer, as in next-front-venue.
      const connect = ticket.getByRole('button', { name: 'Open your wallet', exact: true });
      if (await connect.isVisible()) await connect.click();
      const isRead = (url) => url.pathname === '/api/v1/venue/session' && url.searchParams.get('owner') === owner;
      await page.waitForRequest(
        async (request) => {
          if (request.method() !== 'GET' || !asksOf(request.url()).some(isRead)) return false;
          const response = await request.response();
          return (
            response !== null && (await answersOf(response)).some(({ url, status }) => isRead(url) && (status === 200 || status === 304))
          );
        },
        { timeout: 30000 },
      );
      await readyToTrade(page);
    } catch (e) {
      const text = await ticket.innerText();
      console.log(
        'SETUP_RESULT',
        JSON.stringify(seen),
        [
          'Open your wallet',
          'Allow trading',
          'Waiting for your wallet',
          'Nothing was sent',
          'Check your wallet',
          'Try again',
          'unavailable',
          'rejected',
          'too many',
          'another tab',
          'permission',
          'already in use',
          'already allowed',
          'did not take',
          'session',
          'not connected',
          'turned it down',
          'still checking',
          'failed',
          'not allowed',
          'exceeded',
          'connect the wallet',
          'already',
        ].filter((x) => text.toLowerCase().includes(x.toLowerCase())),
      );
      throw e;
    } finally {
      console.log('PERMISSIONS', JSON.stringify(seen), JSON.stringify(await page.evaluate(() => window.permissionTrace)));
      page.off('request', asked);
      page.off('response', observe);
    }
  });
  await wake('Desktop', book);
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  await home();
  await rooms('Desktop');
  await page.setViewportSize({ width: 393, height: 852 });
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await time('Phone cold Home', async () => {
    await page.goto('/home', { waitUntil: 'domcontentloaded' });
    await home();
  });
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  await time('Phone warm Home', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await home();
  });
  await rooms('Phone');
  await wake('Phone', home);
  await rooms('Phone after simulated wake');
  await rooms('Phone repeat');
  await page.setViewportSize({ width: 1710, height: 980 });
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  await home();
  await rooms('Desktop first visit');
  await rooms('Desktop repeat');
  await wake('Desktop Home', home);
  await rooms('Desktop after simulated wake');
  console.log('UNRESOLVED', JSON.stringify(failures));
  expect(failures).toEqual([]);
  expect(shortSelected).toBe(true);
});
