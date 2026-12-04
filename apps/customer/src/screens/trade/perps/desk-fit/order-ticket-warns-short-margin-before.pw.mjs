import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// The order ticket warns before Review when an order costs more margin than the account has free, at the two computer
// sizes the redesign is drawn at: too big shows the warning and its Add money link in view with Review held; an order the
// free margin covers, an order that only reduces, and an account whose balance could not be read show none.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the order ticket warns of short margin before Review, and only then`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    // TEST: 100 USDC of free perp margin, so a 1 BTC order is far past it and a 0.01 BTC one well inside.
    let unread = false;
    await page.route(/\/api\/v1\/venue\/balances(\?|$)/, (route) => {
      const r = route.request();
      if (unread) return route.fulfill({ status: 503, json: { code: 'venue.unavailable', message: 'The venue did not answer.' } });
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const value = answer.json.value.map((b) => (b.asset === 'USDC-PERP' ? { ...b, free: '100', total: '100' } : b));
      return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
    });
    // TEST: the wallet signs each order, so Review is open without a trading session, and BTC-PERP publishes its fees, so
    // the order's whole cost (margin plus the opening fee) and the free margin are known.
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
    await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      // The venue names the balance that backs a perpetual's margin, as the venue adapters do; the recording predates it.
      const fees = { marginBalance: 'USDC-PERP', makerFeeBps: { known: true, value: '1' }, takerFeeBps: { known: true, value: '3' } };
      const value = answer.json.value.map((m) => (m.symbol === 'BTC-PERP' ? { ...m, ...fees } : m));
      return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

    const ticket = page.getByTestId('perps-ticket');
    const short = ticket.getByTestId('venue-margin-short');
    const review = ticket.getByRole('button', { name: 'Review long' });
    const size = ticket.getByRole('textbox', { name: /^Size/ });
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');

    // Too big: the warning names what is missing and offers Add money, in view, and Review waits.
    await size.fill('1');
    await expect(short).toBeVisible();
    await short.scrollIntoViewIfNeeded();
    await expect(short).toBeInViewport({ ratio: 1 });
    await expect(short).toContainText(/Not enough margin for this order: it needs .+ more\./);
    await expect(short.getByRole('link', { name: 'Add money' })).toHaveAttribute('href', '/trade/perps?open=account');
    await expect(review).toBeDisabled();

    // Reduce-only: the order adds no margin, so nothing is held.
    const reduceOnly = ticket.getByRole('checkbox', { name: 'Reduce-only' });
    await reduceOnly.click();
    await expect(short).toHaveCount(0);
    await reduceOnly.click();
    await expect(short).toBeVisible();

    // Just affordable: the free margin covers it.
    await size.fill('0.01');
    await expect(short).toHaveCount(0);
    await expect(review).toBeEnabled();

    // The balance unread: an unknown is never read as zero, so the same too-big order is not held on it.
    unread = true;
    await page.reload();
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
    await size.fill('1');
    await expect(review).toBeEnabled();
    await expect(short).toHaveCount(0);
  });
}
