import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
test.use({ hasTouch: true });

// Issue 13510: on a 390x844 phone the bar with Long and Short lay over the bottom dock, so a tap on Home opened the order
// ticket and a tap on More did nothing. On every part of every layout, the middle of each dock key is that key's, and Long
// and Short are whole in the window, above the dock, each pressable at its middle. Then each dock key, tapped at its
// middle on each part of the first layout, lands on its own page.
test('desk at 390x844: every dock key and the foot’s Long and Short are pressable at their middles, on every part of every layout', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const dock = page.getByRole('navigation', { name: 'Customer doors on phone', exact: true });
  const tabs = page.getByTestId('perps-phone-tabs');
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(dock).toBeVisible();
  await expect(tabs).toBeVisible();

  /** What a press at the middle of each dock key, and of the foot's Long and Short when drawn, would land on. */
  const pressable = () =>
    page.evaluate(() => {
      const middleOf = (el) => {
        const r = el.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      };
      const keys = [...document.querySelectorAll('nav[aria-label="Customer doors on phone"] a')];
      const dockTop = Math.min(...keys.map((a) => a.closest('nav').getBoundingClientRect().top));
      const out = {};
      for (const key of keys) {
        const hit = document.elementFromPoint(...middleOf(key));
        out[key.textContent.trim()] = hit?.closest('a') === key ? 'its own' : `${hit?.tagName}.${hit?.className}`;
      }
      const bar = document.querySelector('[data-testid="venue-phone-bar"]');
      const r = bar?.getBoundingClientRect();
      if (r && r.height > 0) {
        out.bar = r.top >= -0.5 && r.bottom <= dockTop + 0.5 ? 'above the dock' : `bottom ${r.bottom}, dock top ${dockTop}`;
        for (const side of bar.querySelectorAll('button')) {
          const hit = document.elementFromPoint(...middleOf(side));
          out[side.textContent.trim()] = hit?.closest('button') === side ? 'its own' : `${hit?.tagName}.${hit?.className}`;
        }
      }
      return out;
    });
  const doorNames = (await dock.getByRole('link').allTextContents()).map((name) => name.trim());
  expect(doorNames).toEqual(['Home', 'Money', 'Trade', 'Pay', 'More']);
  const allOwn = (withBar) => ({
    ...Object.fromEntries(doorNames.map((name) => [name, 'its own'])),
    ...(withBar ? { bar: 'above the dock', Long: 'its own', Short: 'its own' } : {}),
  });

  const layoutNames = (await layouts.locator('.tab-main').allTextContents()).map((name) => name.trim());
  expect(layoutNames.length).toBeGreaterThan(1);
  let barsSeen = 0;
  for (const [index, layout] of layoutNames.entries()) {
    await layouts.locator('.tab-main').nth(index).click();
    await expect(layouts.locator('.tab-main').nth(index)).toHaveAttribute('aria-current', 'true');
    for (const part of (await tabs.getByRole('button').allTextContents()).map((name) => name.trim())) {
      await showPart(page, part);
      await expect(tabs.getByRole('button', { name: part, exact: true })).toHaveAttribute('aria-pressed', 'true');
      const withBar = await page.getByTestId('venue-phone-bar').isVisible();
      if (withBar) barsSeen += 1;
      await expect.poll(pressable, `${layout}, ${part}`).toEqual(allOwn(withBar));
    }
  }
  expect(barsSeen, 'the foot’s Long and Short were drawn on some part').toBeGreaterThan(0);

  // Pressed for real, on each part of the first layout: each key lands on its own page.
  await layouts.locator('.tab-main').first().click();
  const parts = (await tabs.getByRole('button').allTextContents()).map((name) => name.trim());
  for (const part of parts) {
    for (const name of doorNames) {
      await showPart(page, part);
      const key = dock.getByRole('link', { name, exact: true });
      const href = await key.getAttribute('href');
      const box = await key.boundingBox();
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page, `${part}: a tap on ${name}`).toHaveURL((url) => url.pathname === new URL(href, url).pathname);
      if (new URL(page.url()).pathname !== '/trade/futures') {
        await page.goBack();
        await expect(tabs).toBeVisible();
      }
    }
  }

  // The foot's Long and Short, tapped at their middles, each bring the ticket up on its side.
  for (const side of ['Long', 'Short']) {
    await showPart(page, 'Positions');
    const key = page.getByTestId('venue-phone-bar').getByRole('button', { name: side, exact: true });
    await expect(key).toBeInViewport({ ratio: 1 });
    const box = await key.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(tabs.getByRole('button', { name: 'Order', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const ticket = page.getByTestId('perps-ticket');
    await expect(ticket.locator('[data-lit-part="sides"] button[aria-pressed="true"]')).toHaveText(side);
  }
  if (process.env.PERPS_FIT_SHOTS) {
    await showPart(page, 'Positions');
    await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/dock-clear-390.png` });
  }
});
