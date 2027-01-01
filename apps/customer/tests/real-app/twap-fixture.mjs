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
  const state = { position: false, filled: '0.2', writes: 0, schedules: 0 };
  const startedAt = new Date().toISOString(),
    endsAt = new Date(Date.now() + 1800000).toISOString();
  const simulated = (path, body) => {
    if (path === statusPath && body?.venue?.id === status.venue.id && body.test === true) {
      // A simulator of an exchange that supports native TWAPs. Practice normally skips the read entirely.
      return { ...body, venue: { ...body.venue, practice: undefined } };
    }
    if (!body || body.venueId !== status.venue.id || !Array.isArray(body.value)) return body;
    if (path === '/api/v1/venue/positions' && state.position) return { ...body, value: [long] };
    if (path !== '/api/v1/venue/orders/over-time') return body;
    state.schedules++;
    return {
      ...body,
      value: ['7', '8'].map((venueOrderId) => ({
        venueOrderId,
        symbol,
        side: 'sell',
        amount: '0.5',
        filled: state.filled,
        reduceOnly: false,
        startedAt,
        endsAt,
        startsAt: null,
      })),
    };
  };
  const matches = (path) => /^\/api\/v1\/venue\/(status|positions|orders\/over-time)$/.test(path);
  await page.route('**/api/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (request.method() !== 'GET') {
      if (!url.pathname.startsWith('/api/v1/venue/')) return route.fallback();
      state.writes++;
      return route.abort();
    }
    const batch = url.pathname === '/api/v1/together';
    const paths = pathsOf(url);
    if (!paths.some(matches)) return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    if (!response.ok()) return route.fulfill({ response });
    const json = await response.json();
    if (!batch) return route.fulfill({ response, json: simulated(url.pathname, json) });
    paths.forEach((path, i) => {
      const answer = json.answers[i];
      if (answer?.status === 200 && matches(path)) answer.body = simulated(path, answer.body);
    });
    return route.fulfill({ response, json });
  });
  return state;
}

/** Leaves the half-close review open. Dispose the page after the check. */
export async function checkTwaps(page, size, seen = () => {}) {
  const state = await twapFixture(page);
  const { origin } = new URL(page.url());
  const phone = size === 'phone';
  const button = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).last();
  const visible = async (scope, text) => scope.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 30000 });
  await page.goto(origin + '/home');
  await visible(page, /Sell BTC TWAP/);
  await seen('home');
  if (!phone) await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox').filter({ visible: true }).last();
  const answer = page.locator('.found, .inkbody').filter({ visible: true }).last();
  for (const query of ['what do i have open', 'my orders']) {
    await input.fill(query);
    await visible(answer, /2 orders/);
    await visible(answer, /0\.3 left/);
    await seen(query);
  }
  assert.ok(state.schedules > 0);
  state.position = true;
  if (!phone) {
    await page.goto(origin + '/trade/futures?symbol=BTC-PERP');
    await button(/^Edit .* exits$/).click();
    await page.getByRole('textbox', { name: 'Stop loss', exact: true }).fill('48000');
    await button('Review exits').click();
    await visible(page.getByRole('dialog').last(), /0\.6 BTC together.*turn your long into a short/);
    await seen('stop');
  }
  // Each order now fits by itself after closing half. Together they exceed the remaining 0.2.
  state.filled = '0.35';
  await page.goto(origin + (phone ? '/coin/BTC' : '/trade/futures?symbol=BTC-PERP'));
  await button(phone ? 'Close half' : /^Close half of /).click();
  await visible(page.getByRole('dialog').last(), /0\.3 BTC together.*turn your long into a short/);
  await seen('half');
  assert.equal(state.writes, 0);
  return { size, ...state };
}
