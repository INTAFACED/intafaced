// TEST only. Start with a disposable signed-in simulator page. Never confirm a review.
// In a walk step, import this file from process.cwd() and call checkTwaps(t.page, t.size) for each screen.
import assert from 'node:assert/strict';
import { answerAfterNavigation } from './navigation.mjs';

const symbol = 'BTC-PERP';
const long = {
  symbol,
  side: 'long',
  size: '0.4',
  entryPrice: '60000',
  markPrice: '60000',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '2400',
  leverageBps: 100000,
  liquidationPrice: { known: false },
};

/** Only the simulator's GET replies change, in this page alone. Preserve its venue, test flag, account and permissions. */
export async function twapFixture(page) {
  const { origin } = new URL(page.url());
  const statusPath = '/api/v1/venue/status';
  const pathsOf = (url) =>
    url.pathname === '/api/v1/together' ? url.searchParams.getAll('ask').map((x) => x.split('?')[0]) : [url.pathname];
  const response = await answerAfterNavigation(
      page,
      (r) => r.ok() && pathsOf(new URL(r.url())).includes(statusPath),
      () => page.goto(origin + '/home'),
    ),
    url = new URL(response.url()),
    json = await response.json();
  const status = url.pathname === statusPath ? json : json.answers[pathsOf(url).indexOf(statusPath)]?.body;
  assert.ok(status?.test === true && status.venue?.proofLevel === 'simulator' && !status.walletReads, 'requires a TEST simulator');
  const state = { position: false, mixed: false, extra: 0, filled: '0.2', reduces: 0, writes: 0, schedules: 0 };
  const startedAt = new Date().toISOString(),
    endsAt = new Date(Date.now() + 1800000).toISOString();
  await page.route('**/api/v1/venue/**', (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    state.writes++;
    return route.abort();
  });
  // Keep the browser's own DNS, authentication and permission checks, including for batched reads.
  await page.exposeFunction('testTwaps', () => {
    state.schedules++;
    const sells = ['7', '8'].map((venueOrderId) => ({
      venueOrderId,
      symbol,
      side: 'sell',
      amount: '0.5',
      filled: state.filled,
      reduceOnly: false,
      startedAt,
      endsAt,
      startsAt: null,
    }));
    // The same 0.02108 BTC that can only reduce, in one order or in two.
    if (state.reduces)
      return sells
        .slice(0, state.reduces)
        .map((one) => ({ ...one, amount: state.reduces === 1 ? '0.02108' : '0.01054', filled: null, reduceOnly: true }));
    if (!state.mixed) return sells;
    return [
      { ...sells[0], amount: '0.015', filled: '0.005' },
      { ...sells[1], amount: state.extra ? '0.123456789' : '0.012', filled: state.extra ? '0.023456781' : '0.002', reduceOnly: true },
      ...Array.from({ length: state.extra }, (_, i) => ({ ...sells[0], venueOrderId: String(10 + i), amount: '0.004', filled: null })),
      {
        venueOrderId: '9',
        symbol,
        side: 'buy',
        amount: '0.003',
        filled: '0',
        reduceOnly: false,
        startedAt: null,
        endsAt: null,
        startsAt: { above: false, price: '45000' },
      },
    ];
  });
  await page.exposeFunction('testLong', () =>
    state.position ? [state.reduces ? { ...long, size: '0.0042', margin: '25.2' } : long] : null,
  );
  await page.addInitScript(
    ({ origin, venueId }) => {
      if (location.origin !== origin) return;
      const read = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await read(input, init);
        if ((!response.ok && response.status !== 422) || (init?.method ?? input.method ?? 'GET') !== 'GET') return response;
        const url = new URL(response.url);
        if (url.origin !== origin) return response;
        const batch = url.pathname === '/api/v1/together';
        const paths = batch ? url.searchParams.getAll('ask').map((x) => x.split('?')[0]) : [url.pathname];
        if (!paths.some((x) => /^\/api\/v1\/venue\/(status|positions|orders\/over-time)$/.test(x))) return response;
        const json = await response.clone().json();
        for (const [i, path] of paths.entries()) {
          const body = batch ? json.answers[i]?.body : json;
          if (path === '/api/v1/venue/status' && body?.venue?.id === venueId && body.test && body.venue.proofLevel === 'simulator') {
            // The practice simulator normally skips this read. Simulate an exchange supporting native TWAPs.
            body.venue.practice = undefined;
          }
          // A simulator without this method replies not_offered instead of returning an empty array.
          if (
            path === '/api/v1/venue/orders/over-time' &&
            body?.intafacedCode === 'trade.venue.not_offered' &&
            body.refusal?.venueId === venueId
          ) {
            const reply = { venueId, value: await window.testTwaps(), asOf: new Date().toISOString() };
            if (!batch) return Response.json(reply);
            json.answers[i] = { status: 200, body: reply };
            continue;
          }
          if (body?.venueId !== venueId || !Array.isArray(body.value)) continue;
          if (path === '/api/v1/venue/positions') body.value = (await window.testLong()) ?? body.value;
          if (path === '/api/v1/venue/orders/over-time') body.value = await window.testTwaps();
        }
        return Response.json(json, { status: response.status, headers: response.headers });
      };
    },
    { origin, venueId: status.venue.id },
  );
  return state;
}

// The DOM still contains the whole price when an ellipsis or a shorter parent hides it.
async function checkRows(list, home) {
  const rows = list.locator(home ? 'button' : 'p').filter({ hasText: 'BTC TWAP' });
  await rows.nth(2).waitFor({ timeout: 30000 });
  await list.scrollIntoViewIfNeeded();
  const texts = await rows.evaluateAll(async (items) => {
    await document.fonts.ready;
    let bottom = 0;
    return items.map((row) => {
      const box = row.getBoundingClientRect();
      if (box.top < bottom || box.bottom > innerHeight) throw Error(`Overlapping or offscreen row: ${row.textContent}`);
      bottom = box.bottom;
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim() || node.parentElement.closest('.face, .coin')) continue;
        range.selectNodeContents(node);
        const lines = [...range.getClientRects()];
        if (!lines.length) throw Error(`Hidden: ${node.textContent}`);
        for (let el = node.parentElement; el; el = el.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(el);
          const bounds = el.getBoundingClientRect();
          for (const line of lines) {
            if (
              ((el === row || overflowX !== 'visible') && (line.left < bounds.left - 1 || line.right > bounds.right + 1)) ||
              ((el === row || overflowY !== 'visible') && (line.top < bounds.top - 1 || line.bottom > bounds.bottom + 1))
            )
              throw Error(`${el.className} clips ${node.textContent}`);
          }
        }
      }
      return row.textContent;
    });
  });
  assert.equal(texts.length, 3);
  assert.ok(texts.some((s) => s.includes('Sell BTC TWAP') && s.includes('0.01 left · 0.005 of 0.015 filled')));
  assert.ok(texts.some((s) => s.includes('Reduce only') && s.includes('0.01 left · 0.002 of 0.012 filled')));
  assert.ok(texts.some((s) => s.includes('0.003 left · 0 of 0.003 filled') && /Starts below\s*45,000/.test(s)));
}

// Count only complete rows. An order in the DOM below the card is not visible.
export async function checkUpcoming(page, total) {
  const card = page.locator('.home .coming:visible');
  await card
    .locator('.list > .soon')
    .nth(total - 1)
    .waitFor({ state: 'attached' });
  await card.evaluate(async () => document.fonts.ready.then(() => true));
  await page.waitForFunction(
    (n) => {
      const card = document.querySelector('.home .coming');
      const list = card?.querySelector('.list');
      if (!list) return false;
      const rows = [...list.querySelectorAll(':scope > .soon')].filter((row) => getComputedStyle(row).visibility === 'visible');
      const edge = list.getBoundingClientRect().bottom;
      return (
        rows.length > 0 &&
        rows.every((row) => row.getBoundingClientRect().bottom <= edge) &&
        (rows.length === n || card.querySelector('.title').textContent.includes(`the next ${rows.length} of ${n}`))
      );
    },
    total,
    { timeout: 10000 },
  );
  return card.locator('.list > .soon:visible').count();
}

/** Leaves the half-close review open. Dispose the page after the check. */
export async function checkTwaps(page, size, seen = () => {}) {
  const state = await twapFixture(page);
  const { origin } = new URL(page.url());
  const phone = size === 'phone';
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
  const visible = async (scope, text) => scope.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 30000 });
  await page.goto(origin + '/home');
  const row = page
    .getByText(/Sell BTC TWAP · 0\.3 left · 0\.2 of 0\.5 filled/)
    .filter({ visible: true })
    .first();
  await row.waitFor({ timeout: 30000 });
  await row.scrollIntoViewIfNeeded();
  // A font can extend past its line height. Check the text against the actual row.
  assert.ok(
    await row.evaluate((el) => {
      const box = el.closest('button').getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(el);
      return (
        el.scrollWidth <= el.clientWidth && [...text.getClientRects()].every((line) => line.top >= box.top && line.bottom <= box.bottom)
      );
    }),
    'Home cuts off progress',
  );
  await seen('home');
  if (!phone) await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox').filter({ visible: true }).last();
  const answer = page.locator('.found, .inkbody').filter({ visible: true }).last();
  for (const query of ['what do i have open', 'my orders']) {
    await input.fill(query);
    await visible(answer, query === 'my orders' ? /^2 orders open$/ : /^You have 2 orders open$/);
    await visible(answer, /0\.3 left/);
    await seen(query);
  }
  assert.ok(state.schedules > 0);
  state.position = true;
  state.mixed = true;
  await page.goto(origin + '/home');
  await checkRows(page.locator('.home .coming:visible'), true);
  await seen('mixed-home');
  if (!phone) await page.keyboard.press('Control+k');
  for (const query of ['my orders', 'what do i have open']) {
    await input.fill(query);
    await visible(answer, query === 'my orders' ? /^3 orders open$/ : /^You have 1 trade and 3 orders open$/);
    await checkRows(answer.locator('.a-told'), false);
    await seen('mixed-' + query);
  }
  if (!phone) {
    state.extra = 2;
    await page.goto(origin + '/home');
    await checkUpcoming(page, 5);
    await seen('five-upcoming');
    state.extra = 0;
  }
  state.mixed = false;
  const reviewStop = async () => {
    if (phone) {
      await page.goto(origin + '/coin/BTC');
      await button('Set stop loss').click();
      await button('3%').click();
      await button('Review').click();
    } else {
      await page.goto(origin + '/trade/futures?symbol=BTC-PERP');
      await button(/^Edit .* exits$/).click();
      await page.getByRole('textbox', { name: 'Stop loss', exact: true }).fill('48000');
      await button('Review exits').click();
    }
  };
  const reviewHalf = async () => {
    await page.goto(origin + (phone ? '/coin/BTC' : '/trade/futures?symbol=BTC-PERP'));
    await button(phone ? 'Close half' : /^Close half of /).click();
  };
  await reviewStop();
  await visible(page.getByRole('dialog').last(), /0\.6 BTC together.*turn your long into a short/);
  await seen('stop');
  // Each order now fits by itself after closing half. Together they exceed the remaining 0.2.
  state.filled = '0.35';
  await reviewHalf();
  await visible(page.getByRole('dialog').last(), /0\.3 BTC together.*turn your long into a short/);
  await seen('half');
  // The schedule advances before the position. The reported remainders now match the long and the half left respectively.
  for (const [filled, review, name] of [
    ['0.3', reviewStop, 'split-stop'],
    ['0.4', reviewHalf, 'split-half'],
  ]) {
    state.filled = filled;
    await review();
    await visible(page.getByRole('dialog').last(), /position and TWAP fills were read separately.*could leave you short/);
    await seen(name);
  }
  // Half of the long stays open, 0.0021, and that is the most that either can still sell.
  for (const [reduces, words] of [
    [1, /A TWAP still sells up to 0\.0021 BTC.*makes your long smaller/],
    [2, /2 TWAPs can sell up to 0\.0021 BTC together.*can make your long smaller/],
  ]) {
    state.reduces = reduces;
    await reviewHalf();
    await visible(page.getByRole('dialog').last(), words);
    await seen(`reduce-only-${reduces}`);
  }
  assert.equal(state.writes, 0);
  return { size, ...state };
}
