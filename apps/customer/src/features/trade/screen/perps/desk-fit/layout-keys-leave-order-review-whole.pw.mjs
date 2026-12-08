import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// An order review open on the desk: the layout keys, Option or Alt with an arrow, a number or N, leave the layout where it
// is, so the review stays a whole modal dialog over the desk and Escape still closes it (issue 13354). The two layouts the
// keys would move between put the Order panel in different columns, so a switch would move the review's panel under it.
test('desk at 1440x900: Alt with →, ←, 1 or N during an order review keeps the layout, the review modal and whole, and Escape closes it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  // The wallet signs each order, so Review is open without a trading session.
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  // The demo world has no answer for the review's preview: a TEST one, figures known, for the review to draw.
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(DEMO_NOW).toISOString(),
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '58.843' },
          role: 'taker',
          venueFee: known({ asset: 'USDC', amount: '0.264794' }),
          builderFee: known({ asset: 'USDC', amount: '0.058843' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('58.843'), liquidationPrice: known('53500') },
        },
      },
    });
  });
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const layouts = page.getByTestId('perps-layouts');
  const shown = () => layouts.locator('[aria-current="true"]').textContent();
  const ticket = page.getByTestId('perps-ticket');
  /** The Order panel's column: its left edge, rounded to the pixel. */
  const column = async () => Math.round((await ticket.boundingBox()).x);

  // Trade, which Alt+1 and Alt+← reach from Chart focus, holds the Order panel in another column than Chart focus does.
  await layouts.getByRole('button', { name: 'Trade', exact: true }).click();
  const onTrade = await column();
  await layouts.getByRole('button', { name: 'Chart focus', exact: true }).click();
  expect(await shown()).toBe('Chart focus');
  expect(onTrade, 'Trade puts the Order panel in another column').not.toBe(await column());

  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 5_000 });
  const review = page.locator('dialog:modal');
  await expect(review).toHaveCount(1);
  await expect(review.getByRole('button', { name: 'Open long' })).toBeVisible();

  /** The review is one modal dialog, drawn whole inside the window. */
  const whole = async (after) => {
    await expect(page.locator('dialog:modal'), `${after}: the review stays modal`).toHaveCount(1);
    const box = await review.boundingBox();
    expect(box.y, `${after}: the review starts inside the window`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `${after}: the review ends inside the window`).toBeLessThanOrEqual(900 + 0.5);
    await expect(review.getByRole('button', { name: 'Open long' }), `${after}: Open long is in view`).toBeInViewport({ ratio: 1 });
  };
  await whole('before a key');
  for (const press of ['Alt+ArrowRight', 'Alt+ArrowLeft', 'Alt+Digit1', 'Alt+KeyN']) {
    await page.keyboard.press(press);
    expect(await shown(), `${press} leaves the layout`).toBe('Chart focus');
    await expect(page.getByTestId('perps-presets'), `${press} opens no New layout list`).toHaveCount(0);
    await whole(`after ${press}`);
  }

  await page.keyboard.press('Escape');
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open long' })).toHaveCount(0);
  // With the review closed, the layout keys switch again.
  await page.keyboard.press('Alt+Digit1');
  expect(await shown()).toBe('Trade');
});
