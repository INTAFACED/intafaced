// World: book, restart
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo, venueRecord, testVenue } from './venue.mjs';
import { expectFront, openWallet } from './next-front.mjs';
import { button, coin, allow, openReview } from './next-phone.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { afterClosing } from './next-balances.mjs';
import { answersOf, asksOf } from './gathered.mjs';

test.use({ ...devices['iPhone 15'], viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-recovery');
const wait = { timeout: 30_000 };

// Catches a second entry after the phone misses its answer, a lost exit when editing the other one,
// and a half close leaving some of the remaining position unprotected.
test('one phone long survives a lost reply, a reconnect and a second tab, then both exits follow the remaining size', async ({
  page,
  context,
}) => {
  test.setTimeout(480_000);
  // Disposable measurement. Emit only elapsed milliseconds and counts.
  page.on('console', (m) => {
    if (/^(COVER|TAPPED|SETTLED|AFTER|MARK) [0-9,]+$/.test(m.text())) console.log(m.text());
  });
  await page.addInitScript(() => {
    let gl = 0,
      lens = 0,
      chart = 0,
      writes = 0,
      lower = 0,
      down = 0,
      click = 0,
      previous;
    const here = () => Math.round(performance.now());
    const label = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (word, ...rest) {
      if (this.canvas.closest('.coinpage') && String(word).replace(/\D/g, '').startsWith('60123')) {
        window.newMark = true;
      }
      return label.call(this, word, ...rest);
    };
    const see = (api, k) => {
      if (!api) return;
      const original = api.prototype[k];
      api.prototype[k] = function (...args) {
        const c = this.canvas;
        if (c?.closest?.('.scene[inert],.sh.under')) {
          if (c.classList.contains('pool')) gl++;
          else if (c.classList.contains('lensed')) lens++;
          else if (c.classList.contains('candles') || !c.classList.contains('small')) chart++;
        }
        return original.apply(this, args);
      };
    };
    see(window.WebGL2RenderingContext, 'drawArrays');
    see(window.WebGLRenderingContext, 'drawArrays');
    see(window.CanvasRenderingContext2D, 'drawImage');
    see(window.CanvasRenderingContext2D, 'clearRect');
    const panel = () => [...document.querySelectorAll('.sh:not(.under)')].at(-1);
    let result,
      settled = 0;
    addEventListener(
      'pointerdown',
      (e) => {
        const go = e.target.closest('button');
        if (settled && result === panel() && here() - settled < 4000) {
          const at = here(),
            from = at - settled;
          requestAnimationFrame(() => console.log('AFTER ' + [from, here() - at].join(',')));
        }
        if (go?.textContent.trim() !== 'Review') return;
        down = here();
        previous = panel();
        click = 0;
      },
      true,
    );
    addEventListener(
      'click',
      () => {
        if (down) click = here();
      },
      true,
    );
    new MutationObserver((entries) => {
      if (result && !settled && result.hasAttribute('data-still')) {
        settled = here();
        const since = settled;
        let last = since,
          max = 0;
        const track = () => {
          const at = here();
          max = Math.max(max, at - last);
          last = at;
          if (at - since < 2000) requestAnimationFrame(track);
          else console.log('SETTLED ' + [max, Number(!!document.querySelector('[data-stalled]'))].join(','));
        };
        requestAnimationFrame(track);
      }
      for (const e of entries) {
        const b = e.target.parentElement;
        if (b?.closest('.scene[inert]')) writes++;
        if (b?.closest('.sh.under')) lower++;
      }
      if (down && click && panel() && panel() !== previous) {
        const start = down,
          pressed = click,
          rendered = here();
        down = 0;
        result = panel();
        settled = 0;
        requestAnimationFrame(() => {
          const frame = here();
          requestAnimationFrame(() =>
            console.log(
              'TAPPED ' +
                [pressed - start, rendered - start, frame - start, here() - start, Number(!!document.querySelector('[data-stalled]'))].join(
                  ',',
                ),
            ),
          );
        });
      }
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    setInterval(() => {
      if (panel())
        console.log(
          'COVER ' +
            [
              here(),
              document.querySelectorAll('.sh.under').length,
              gl,
              lens,
              chart,
              writes,
              lower,
              Number(!!document.querySelector('[data-stalled]')),
            ].join(','),
        );
      gl = lens = chart = writes = lower = 0;
    }, 2000);
  });
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  const browserWallet = await installTestWallet(page, { privateKey, chainId });
  const record = async (path) => (await venueRecord(owner, path)).value;
  const entries = async () => (await record('/order-history')).filter(({ order }) => !order.reduceOnly && !order.trigger).length;
  const size = toUnits('0.01');
  const state = async (held, stop, target) => {
    // TEST keeps the submitted amount on a waiting exit. At trigger, reduce-only caps it to the position then held
    // (venue-sim, fillable). Check the unchanged order as well as the exact amount it can still close.
    const exits = [];
    for (const [role, price] of [
      ['stop_loss', stop],
      ['take_profit', target],
    ]) {
      if (price) exits.push(['BTC-PERP', 'sell', true, role, 'mark', 'waiting', toUnits(price), size, held]);
    }
    await expect
      .poll(async () => (await record('/positions')).map((p) => [p.symbol, p.side, toUnits(p.size)]), wait)
      .toEqual(held ? [['BTC-PERP', 'long', held]] : []);
    await expect
      .poll(
        async () =>
          (await record('/open-orders'))
            .map((o) => [
              o.symbol,
              o.side,
              o.reduceOnly,
              o.trigger?.role,
              o.trigger?.source,
              o.trigger?.state,
              toUnits(o.trigger.price),
              toUnits(o.remaining),
              o.reduceOnly && toUnits(o.remaining) > held ? held : toUnits(o.remaining),
            ])
            .sort(),
        wait,
      )
      .toEqual(exits);
    expect(await entries()).toBe(1);
  };
  const bitcoin = (tab) => tab.getByRole('dialog').filter({ has: tab.getByText('Bitcoin', { exact: true }) });
  const show = async (tab, stop, target, expectedSize = size) => {
    const panel = bitcoin(tab);
    await expect(button(panel, stop ? 'Move stop' : 'Set stop')).toBeVisible(wait);
    await expect(panel.getByText('Long', { exact: true })).toBeVisible(wait);
    await expect(panel.getByText('Size and worth', { exact: true }).locator('..')).toContainText(fromUnits(expectedSize) + ' BTC', wait);
    for (const [kind, price] of [
      ['Stop', stop],
      ['Target', target],
    ]) {
      if (price)
        await expect(button(panel, new RegExp('^' + kind + ', from now ' + BigInt(price).toLocaleString('en-US') + ' '))).toBeVisible(wait);
      else await expect(button(panel, 'No ' + kind.toLowerCase() + ' Set one')).toBeVisible(wait);
    }
  };
  const review = async (scope, asked) => {
    const go = button(scope, 'Review');
    await openReview(scope, go, asked, browserWallet);
  };
  const confirm = async (label, asked) => {
    const hold = button(page, 'Hold to ' + label);
    const dialog = page.getByRole('dialog', { name: label[0].toUpperCase() + label.slice(1), exact: true });
    await allow(dialog, hold, asked, browserWallet);
    await expect(hold).toBeEnabled();
    return { hold, dialog };
  };
  const reviewedSize = (dialog) => dialog.getByText('Size', { exact: true }).locator('..').locator('b');
  const fill = async (scope, name, value) => {
    const field = scope.getByRole('textbox', { name });
    // A fill can start while the sheet is sliding in. Tap waits for a stable field. In #17954 Worth was
    // empty after both prices were entered, so Review stayed disabled before the first permission.
    await field.tap(wait);
    await expect(field).toBeFocused(wait);
    await field.fill(value);
    await field.blur();
    await expect(field).toHaveValue(value, wait);
  };
  await signIn(page, run.read().listed, '/verification');
  await coin(page);
  await button(bitcoin(page), 'Long').tap();
  const ticket = page.getByRole('dialog', { name: 'Long Bitcoin', exact: true });
  await fill(ticket, /^Worth/, '607');
  await fill(ticket, 'Stop, a price', '57000');
  await fill(ticket, 'Target, a price', '63000');
  const asked = new Set();
  await review(ticket, asked);
  const entry = await confirm('long BTC', asked);
  await expect(entry.dialog.getByText(/^Stop at 57,000/)).toBeVisible();
  await expect(entry.dialog.getByText(/^Target at 63,000/)).toBeVisible();
  await expect(reviewedSize(entry.dialog)).toHaveText('0.01 BTC');
  const submitted = '**/api/v1/venue/submit';
  let lost = 0;
  await page.route(submitted, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    if ((await entries()) === 0) return route.fulfill({ response });
    lost++;
    await route.abort('connectionreset');
  });
  await entry.hold.click({ delay: 1200 });
  await expect.poll(() => lost, wait).toBe(1);
  await state(size, '57000', '63000');
  await expect(page.getByRole('heading', { name: /^(No answer yet|There is an answer now|BTC long is open)$/ })).toBeVisible(wait);
  try {
    await context.setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    expect(await entries()).toBe(1);
  } finally {
    await context.setOffline(false);
  }
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await page.reload();
  await expectFront(page, 'next');
  const market = async (tab) => {
    await button(tab.getByRole('navigation', { name: 'Rooms' }), 'Markets').tap(wait);
    await expect(button(tab.getByRole('navigation', { name: 'What kind' }), 'All')).toHaveAttribute('aria-pressed', 'true', wait);
    await button(tab.getByRole('region', { name: 'Markets', exact: true }), /^(Bitcoin|BTC)\b/).tap(wait);
  };
  // Reload opens the trade that was on its way. Check the current coverage, separately from the history.
  const restored = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'BTC long', exact: true }) });
  for (const [label, value] of [
    ['Now', '0.01 BTC'],
    ['Protected now', 'all of it, at 57,000'],
    ['Target', 'all of it, at 63,000'],
  ]) {
    const line = restored.getByText(label, { exact: true }).locator('..');
    await expect(label === 'Target' ? line.filter({ hasText: 'all of it, at' }) : line).toContainText(value, wait);
  }
  await button(restored, 'Look at Bitcoin').tap(wait);
  await show(page, '57000', '63000');
  const second = await context.newPage();
  try {
    await installTestWallet(second, { privateKey, chainId });
    await second.goto('/home');
    await expectFront(second, 'next');
    await expect(second.locator('html')).toHaveAttribute('data-phone', '');
    await market(second);
    const details = bitcoin(second);
    const giveAccess = button(details, 'Long');
    await expect(button(details, 'Move stop').or(giveAccess)).toBeVisible(wait);
    if (await giveAccess.isVisible()) {
      await giveAccess.tap(wait);
      const form = second.getByRole('dialog', { name: 'Long Bitcoin', exact: true });
      await fill(form, /^Worth/, '607');
      await openWallet(second, 'tap');
      await expect(button(details, 'Move stop')).toBeVisible(wait);
      await button(form, 'Close this page').tap(wait);
    }
    await show(second, '57000', '63000');
    await state(size, '57000', '63000');
    expect(lost).toBe(1);
  } finally {
    await second.close();
    await page.unroute(submitted);
  }
  // The second tab can renew sign-in. Wait for a read begun here after it closes before asking for a new permission (#17651).
  await page.waitForRequest(async (request) => {
    const isRead = (url) => url.pathname === '/api/v1/venue/session' && url.searchParams.get('owner') === owner;
    if (request.method() !== 'GET' || !asksOf(request.url()).some(isRead)) return false;
    const response = await request.response();
    return response !== null && (await answersOf(response)).some(({ url, status }) => isRead(url) && (status === 200 || status === 304));
  }, wait);
  const closeSheets = async () => {
    const close = button(page, 'Close this page');
    for (let i = 0; i < 4; i++) {
      // A leaving sheet keeps its identity until it unmounts, but its controls are inert. Never let a tap
      // follow a moving "last" button to a different sheet or a market filter underneath (#18390).
      const live = await close.evaluateAll((buttons) => buttons.map((b) => b.closest('[role="dialog"]')?.getAttribute('data-id')));
      if (!live.length) break;
      const id = live.at(-1);
      expect(id).toMatch(/^\d+$/);
      const sheet = page.locator(`[role="dialog"][data-id="${id}"]`);
      await button(sheet, 'Close this page').tap(wait);
      await expect(sheet).toHaveCount(0, wait);
      await expect.poll(() => close.count(), wait).toBeLessThan(live.length);
    }
    await expect(close).toHaveCount(0);
    await expect(page.locator('[role="dialog"][data-id]')).toHaveCount(0, wait);
  };
  const edited = new Set();
  const move = async (what, price) => {
    const panel = bitcoin(page);
    if (what === 'target') await button(panel, 'More').tap();
    await button(panel, what === 'stop' ? 'Move stop' : 'Target').tap();
    await fill(page, what === 'stop' ? /^Sell if the mark price falls to/ : /^Sell when the mark price reaches/, price);
    await review(
      page
        .getByRole('dialog')
        .filter({ has: page.getByRole('textbox', { name: /^Sell (if the mark price falls to|when the mark price reaches)/ }) }),
      edited,
    );
    const { hold, dialog } = await confirm('set the ' + what, edited);
    await expect(
      dialog.getByText(new RegExp('^' + (what === 'stop' ? 'Stop' : 'Target') + ' at ' + BigInt(price).toLocaleString('en-US'))),
    ).toBeVisible();
    await hold.click({ delay: 1200 });
    await expect(page.getByRole('heading', { name: 'Your ' + what + ' stands', exact: true })).toBeVisible(wait);
  };
  await move('stop', '58000');
  await state(size, '58000', '63000');
  await closeSheets();
  await market(page);
  await show(page, '58000', '63000');
  await move('target', '64000');
  await state(size, '58000', '64000');
  await closeSheets();
  await market(page);
  await show(page, '58000', '64000');
  const close = async (part) => {
    await button(bitcoin(page), part ? 'Close half' : 'Close').tap();
    const { dialog, hold } = await confirm(part ? 'close half of BTC' : 'close BTC', edited);
    await expect(reviewedSize(dialog)).toHaveText(fromUnits(size / 2n) + ' BTC');
    await hold.click({ delay: 1200 });
    await expect(page.getByRole('heading', { name: part ? 'BTC is smaller now' : 'BTC is closed', exact: true })).toBeVisible(wait);
  };
  await close(true);
  await state(size / 2n, '58000', '64000');
  const half = page.getByRole('dialog', { name: 'BTC is smaller now', exact: true });
  await expect(half.getByText('Protected now', { exact: true }).locator('..')).toContainText('all of it, at 58,000', wait);
  await expect(half.getByText('Target', { exact: true }).locator('..')).toContainText('all of it, at 64,000', wait);
  await show(page, '58000', '64000', size / 2n);
  await closeSheets();
  const remove = async (what) => {
    const search = page.getByRole('combobox', { name: 'Search or say what to do' });
    await search.fill('BTC no ' + what);
    await button(page, 'Review').tap(wait);
    const { hold, dialog } = await confirm('take the ' + what + ' away', edited);
    await expect(dialog).toContainText('This takes your ' + what + ' away.');
    await hold.click({ delay: 1200 });
    await expect(page.getByRole('heading', { name: 'The ' + what + ' is gone', exact: true })).toBeVisible(wait);
  };
  await remove('target');
  await state(size / 2n, '58000', null);
  await closeSheets();
  await market(page);
  await show(page, '58000', null, size / 2n);
  const old = (await record('/positions'))[0].markPrice;
  const change = async (price) => {
    for (const symbol of ['BTC-USDC', 'BTC-PERP']) {
      for (const path of ['/test/ladder-mid', '/test/set-mark']) expect((await testVenue(path, { symbol, price })).status).toBe(200);
    }
  };
  await button(bitcoin(page), 'Move stop').tap();
  const current = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: /^Sell if the mark price falls to/ }) });
  await expect(current).toBeVisible(wait);
  await change('60123');
  await expect.poll(async () => toUnits((await record('/positions'))[0].markPrice), wait).toBe(toUnits('60123'));
  await expect
    .poll(
      () =>
        page
          .locator('.coinpage .c-now')
          .first()
          .evaluate((e) => e.textContent.replace(/\D/g, '').includes('60123')),
      wait,
    )
    .toBe(true);
  expect(await page.evaluate(() => !!window.newMark)).toBe(false);
  await button(current, 'Close this page').tap(wait);
  await expect(current).toHaveCount(0, wait);
  await expect.poll(() => page.evaluate(() => !!window.newMark), wait).toBe(true);
  console.log('MARK 1');
  await change(old);
  await closeSheets();
  await remove('stop');
  await state(size / 2n, null, null);
  await closeSheets();
  await market(page);
  await show(page, null, null, size / 2n);
  await close(false);
  await state(0n, null, null);
  await afterClosing(page, owner, START, true);
  expect(await entries()).toBe(1);
});
