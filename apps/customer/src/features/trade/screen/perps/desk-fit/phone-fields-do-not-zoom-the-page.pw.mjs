import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
test.use({ hasTouch: true, isMobile: true });

// Issue 13374: Safari on an iPhone zooms the page into a pressed field whose text is under 16px, and stays zoomed. Chromium
// doesn't, so the check is each field's text size, on a screen a finger uses.
const FIELDS = ':is(.pd, .xd) :is(input:not([type="checkbox"], [type="radio"]), select, textarea, .lt-select-button)';

/** The names of the fields drawn now, and those whose text is under 16px. */
const fieldsShown = (page) =>
  page.evaluate((selector) => {
    const shown = [...document.querySelectorAll(selector)].filter((el) => el.getClientRects().length > 0);
    const name = (el) => el.getAttribute('aria-label') ?? el.labels?.[0]?.textContent ?? el.textContent;
    return {
      names: shown.map(name),
      small: shown
        .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
        .map((el) => `${name(el)}: ${getComputedStyle(el).fontSize}`),
    };
  }, FIELDS);

test('desk at 390x844, by touch: every field a trader types or picks in has text of 16px or more', async ({ page }) => {
  await openDesk(page, 390, 844);
  for (const [part, expected] of [
    ['Chart', ['Search markets']],
    ['Order', ['Size in', 'Size (BTC)', 'Price', 'Time in force', 'Take profit (optional)', 'Stop loss (optional)', 'Leverage (times)']],
    ['Positions', ['Close percent of BTC-PERP']],
  ]) {
    await showPart(page, part);
    await expect.poll(async () => (await fieldsShown(page)).names, part).toEqual(expect.arrayContaining(expected));
    expect((await fieldsShown(page)).small, part).toEqual([]);
  }

  const percent = page.getByRole('textbox', { name: 'Close percent of BTC-PERP', exact: true });
  await percent.fill('100');
  expect(await percent.evaluate((el) => el.scrollWidth - el.clientWidth), '100 shows whole in its box').toBeLessThanOrEqual(0);
});

test('spot desk at 390x844, by touch: every field a trader types or picks in has text of 16px or more', async ({ page }) => {
  await openDesk(page, 390, 844);
  await page.goto('/trade/spot/PURR-USDC');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  // On a phone the spot desk shows one part at a time, as the futures desk does: each part's fields, each at 16px or more.
  for (const [part, expected] of [
    ['Chart', ['Search markets']],
    ['Order', ['Price', 'Amount', 'Total']],
  ]) {
    await showPart(page, part);
    await expect.poll(async () => (await fieldsShown(page)).names, part).toEqual(expect.arrayContaining(expected));
    expect((await fieldsShown(page)).small, part).toEqual([]);
  }
  // Every other phone part too (Markets, Positions, …): whatever fields it draws are 16px or more.
  const parts = await page.getByTestId('perps-phone-tabs').getByRole('button').allTextContents();
  expect(parts.length, 'the phone parts').toBeGreaterThan(2);
  for (const part of parts.map((name) => name.trim()).filter((name) => !['Chart', 'Order'].includes(name))) {
    await showPart(page, part);
    expect((await fieldsShown(page)).small, part).toEqual([]);
  }
});

test('desk at 390x844, by touch: a pinch still zooms the page', async ({ page }) => {
  await openDesk(page, 390, 844);
  await showPart(page, 'Order');
  const scale = () => page.evaluate(() => visualViewport.scale);
  expect(await scale()).toBe(1);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.synthesizePinchGesture', { x: 195, y: 300, scaleFactor: 2 });
  await expect.poll(scale).toBeGreaterThan(1.5);
});
