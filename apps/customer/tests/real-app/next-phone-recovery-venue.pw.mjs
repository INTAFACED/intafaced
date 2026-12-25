// World: book, restart
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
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
  const panel = page.locator('.sh.on[data-page="coin"][data-still]');
  await expect(panel).toBeVisible(wait);
  const observed = await panel.evaluate(async (sheet) => {
    const buttons = [...document.querySelectorAll('.scene .groups button')];
    const oil = buttons.find((b) => b.textContent === 'Oil, gas');
    const all = buttons.find((b) => b.textContent === 'All');
    if (!oil || all?.getAttribute('aria-pressed') !== 'true') throw Error('Expected All on Markets');
    oil.parentElement.scrollLeft = oil.parentElement.scrollWidth;
    let clicks = 0;
    oil.addEventListener('click', () => clicks++);
    sheet.querySelector('.sh-x').click();
    await Promise.resolve();
    if (!sheet.isConnected || sheet.matches('.on') || !sheet.querySelector('.sh-head[inert]')) throw Error('Expected an exiting sheet');
    const r = oil.getBoundingClientRect();
    const point = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    const stack = document.elementsFromPoint(point.clientX, point.clientY);
    const touch = (type, touches) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: [point] } });
      sheet.dispatchEvent(event);
      return event.defaultPrevented;
    };
    touch('touchstart', [point]);
    const prevented = touch('touchend', []);
    await Promise.resolve();
    return {
      panelHit: stack[0] === sheet,
      oilBehind: stack.includes(oil),
      prevented,
      clicks,
      all: all.getAttribute('aria-pressed'),
      oil: oil.getAttribute('aria-pressed'),
    };
  });
  expect(observed).toEqual({ panelHit: true, oilBehind: true, prevented: true, clicks: 0, all: 'true', oil: 'false' });
  await expect(page.locator('.sh')).toHaveCount(0);
  await button(page.getByRole('region', { name: 'Markets', exact: true }), /^(Bitcoin|BTC)\b/).tap(wait);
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
      // An outgoing parent can disappear between reads. Use the same count to decide whether to tap and to check progress (#17904).
      const before = await close.count();
      if (before === 0) break;
      // One close can also dismiss its parent. An outgoing sheet may leave while the tap waits for it to settle, and on a slow
      // machine the one on top can need longer than one try to come to rest. A try that timed out touched nothing.
      const until = Date.now() + wait.timeout;
      for (let tapped = false; !tapped && (await close.count()) >= before;) {
        try {
          await close.last().tap({ timeout: 5000 });
          tapped = true;
        } catch (error) {
          if (error.name !== 'TimeoutError' || (Date.now() >= until && (await close.count()) >= before)) throw error;
        }
      }
      await expect.poll(() => close.count(), wait).toBeLessThan(before);
    }
    await expect(close).toHaveCount(0);
  };
  const edited = new Set();
  const move = async (what, price) => {
    const panel = bitcoin(page);
    if (what === 'target') await button(panel, 'More').tap();
    await button(panel, what === 'stop' ? 'Move stop' : 'Target').tap();
    await fill(page, what === 'stop' ? /^Sell if it falls to/ : /^Sell when it reaches/, price);
    await review(
      page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: /^Sell (if it falls to|when it reaches)/ }) }),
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
