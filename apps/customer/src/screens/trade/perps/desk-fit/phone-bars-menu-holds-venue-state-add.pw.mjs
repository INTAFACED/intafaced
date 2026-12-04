import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';

useDemoNode();

// On a 390x844 phone (issue 12724): the top bar's keys (Add panel, alerts, settings, full screen) and the venue's state
// share one row inside the window with none overlapping another, and Add panel keeps its spoken name.
test('desk at 390x844: the bar’s menu holds the venue state and Add panel, its keys on one row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const add = page.getByTestId('perps-panel-add');
  const state = page.getByTestId('perps-market-status');
  await expect(state).toBeHidden();
  await page.getByTestId('perps-bar-more').click();
  await expect(add).toBeVisible();
  await expect(add).toHaveAccessibleName('Add panel');
  await expect(state).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/bar-phone-390.png` });

  const row = await page.getByTestId('perps-bar').evaluate((bar) => {
    const keys = bar.querySelector('.topbar-right');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const items = [...keys.querySelectorAll('button')].map((el) => ({
      id: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent.trim(),
      ...box(el),
    }));
    return {
      bar: box(bar),
      add: box(bar.querySelector('[data-testid="perps-panel-add"]')),
      state: box(bar.querySelector('[data-testid="perps-market-status"]')),
      items,
    };
  });

  const middle = (b) => (b.top + b.bottom) / 2;
  expect(row.items.length, `expected top-bar keys: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(4);
  expect(row.add.width, `Add panel keeps a tappable width: ${JSON.stringify(row.add)}`).toBeGreaterThanOrEqual(24);
  expect(row.add.height, `Add panel keeps a tappable height: ${JSON.stringify(row.add)}`).toBeGreaterThanOrEqual(24);
  for (const item of row.items) {
    expect(Math.abs(middle(item) - middle(row.add)), `${item.id} on the same row as Add panel: ${JSON.stringify(row)}`).toBeLessThanOrEqual(
      4,
    );
    expect(item.left, `${item.id} starts inside the window: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(-0.5);
    expect(item.right, `${item.id} ends inside the window: ${JSON.stringify(row)}`).toBeLessThanOrEqual(390.5);
  }
  expect(row.state.left, 'the venue state starts inside the window').toBeGreaterThanOrEqual(-0.5);
  expect(row.state.right, 'the venue state ends inside the window').toBeLessThanOrEqual(390.5);
  for (let i = 1; i < row.items.length; i += 1) {
    expect(row.items[i].left, `${row.items[i].id} starts after ${row.items[i - 1].id}: ${JSON.stringify(row)}`).toBeGreaterThanOrEqual(
      row.items[i - 1].right - 0.5,
    );
  }

  await add.click();
  const gallery = page.getByTestId('perps-gallery');
  await expect(gallery).toBeVisible();
  const galleryBox = await gallery.boundingBox();
  expect(galleryBox, 'panel gallery has a box').not.toBeNull();
  expect(galleryBox.x, `panel gallery starts inside the window: ${JSON.stringify(galleryBox)}`).toBeGreaterThanOrEqual(-0.5);
  expect(galleryBox.x + galleryBox.width, `panel gallery ends inside the window: ${JSON.stringify(galleryBox)}`).toBeLessThanOrEqual(390.5);
});
