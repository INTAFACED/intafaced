import { boxOf, openDesk, routeDayTicker, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13326: the desk's Full screen key, its settings key (the comma) and its shortcuts key (Ctrl or ⌘ with /), and
// Accessible colours, pressed in a browser. Controls are found by their names, not their place: the desk is still moving.

/** Where each of the desk's panels lies, by its name. */
const layoutOf = (page) =>
  page.locator('.pd').evaluate((desk) =>
    [...desk.querySelectorAll('.pd-panel')].map((el) => {
      const r = el.getBoundingClientRect();
      return [el.getAttribute('aria-label'), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }),
  );

test('desk at 1440x900: Full screen fills the screen with the desk, reads Leave full screen, and leaving keeps the layout', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page));
  const before = await layoutOf(page);
  expect(before.length).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName ?? null)).toBe('HTML');
  const leave = page.getByRole('button', { name: 'Leave full screen', exact: true });
  await expect(leave).toBeVisible();
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toHaveCount(0);
  // The desk fills the screen it is shown on, edge to edge, under the TEST banner a test stack keeps on top (28 px,
  // deployment/test-banner.mjs; none on a real stack, so 0 there).
  const desk = await boxOf(page.locator('.pd'));
  const [width, height, banner] = await page.evaluate(() => [
    innerWidth,
    innerHeight,
    Math.round(document.getElementById('local-test-stack-banner')?.getBoundingClientRect().height ?? 0),
  ]);
  expect([Math.round(desk.x), Math.round(desk.y), Math.round(desk.width), Math.round(desk.height)]).toEqual([
    0,
    banner,
    width,
    height - banner,
  ]);

  await leave.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  expect(await layoutOf(page)).toEqual(before);
});

test('desk at 1440x900: the comma opens Settings and Ctrl or ⌘ with / opens and closes the shortcuts, neither while typing', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => routeDeskSettings(page));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });

  // Typing in a field of the order ticket: a comma and Ctrl or ⌘ with / are only typing.
  const field = page.locator('.pd-panel[data-type="order-entry"]').getByRole('textbox').first();
  await field.click();
  await page.keyboard.press(',');
  await page.keyboard.press('Control+/');
  await page.keyboard.press('Meta+/');
  await expect(settings).toHaveCount(0);
  await expect(shortcuts).toHaveCount(0);
  await field.blur();

  await page.keyboard.press(',');
  await expect(settings).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  for (const chord of ['Control+/', 'Meta+/']) {
    await page.keyboard.press(chord);
    await expect(shortcuts, chord).toBeVisible();
    await page.keyboard.press(chord);
    await expect(shortcuts, chord).toHaveCount(0);
  }
});

test('desk at 1440x900: Accessible colours, turned on in Settings, changes the loss colour on the desk and is kept after a reload', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page);
    await routeDayTicker(page);
  });
  // The chart's day change is a loss (BTC-PERP down 6.08%): drawn in the loss colour.
  const loss = page.getByTestId('perps-chart-change');
  await expect(loss).toHaveAttribute('data-direction', 'down');
  const colourOf = () => loss.evaluate((el) => getComputedStyle(el).color);
  const red = await colourOf();

  await page.keyboard.press(',');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toBeVisible();
  const accessible = settings.getByRole('switch', { name: 'Accessible colours' });
  await expect(accessible).toHaveAttribute('aria-checked', 'false');
  await accessible.click();
  await expect(accessible).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  const violet = await colourOf();
  expect(violet).not.toBe(red);
  // The loss is drawn in the palette's violet, the colour the desk names for it.
  expect(violet).toBe(
    await page.locator('.pd').evaluate((desk) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--lit-link-2)';
      desk.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }),
  );

  await page.reload();
  await expect(loss).toHaveAttribute('data-direction', 'down');
  await expect.poll(colourOf).toBe(violet);
});
