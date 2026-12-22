import { openDesk, routeDeskAlerts, routeDeskSettings, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const CONTROLS =
  'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="slider"], [role="option"], [role="menuitem"]';

const pressAll = (page, root) =>
  page.evaluate(
    ([root, selector]) => {
      const named = (el) =>
        `${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).slice(0, 40)} "${(el.getAttribute('aria-label') || el.textContent || el.type || '').trim().slice(0, 28)}"`;
      const missed = [];
      let checked = 0;
      for (const el of document.querySelector(root).querySelectorAll(selector)) {
        if (!el.checkVisibility({ visibilityProperty: true }) || el.closest('.skip-link, #tv-attr-logo, .lit-sr, .lt-sr, [inert]'))
          continue;
        if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue;
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height) continue;
        checked += 1;
        const x = b.left + b.width / 2;
        const y = b.top + b.height / 2;
        for (const [side, dx, dy] of [
          ['at', 0, 0],
          ['above', 0, -21],
          ['below', 0, 21],
          ['left of', -21, 0],
          ['right of', 21, 0],
        ]) {
          const hit = document.elementFromPoint(x + dx, y + dy);
          if (!hit || ![el, ...(el.labels ?? [])].some((own) => own.contains(hit)))
            missed.push(
              `${side} ${named(el)} ${Math.round(b.width)}x${Math.round(b.height)}@${Math.round(x)},${Math.round(y)}: ${hit ? named(hit) : 'nothing'}`,
            );
        }
      }
      return { checked, missed };
    },
    [root, CONTROLS],
  );

test('desk at 390x844: every control of the Trade layout and of its settings takes a press 44px wide and tall', async ({ page }) => {
  await openDesk(page, 390, 844, () => routeDeskSettings(page));
  const holds = async (where, root, least) => {
    const { checked, missed } = await pressAll(page, root);
    expect.soft(missed, where).toEqual([]);
    expect(checked, where).toBeGreaterThan(least);
  };
  for (const part of ['Chart', 'Order', 'Positions', 'Markets']) {
    await showPart(page, part);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING);
    await holds(part, 'body', 30);
  }
  await page.getByRole('button', { name: 'Desk menu' }).click();
  await holds('Desk menu', '.topbar', 15);
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  for (const id of ['display', 'orders', 'daily-loss', 'chart-display', 'chart-price', 'chart-data', 'chart-trading']) {
    await page.getByTestId(`perps-settings-tab-${id}`).click();
    await expect(page.getByTestId(`perps-settings-${id}`)).toBeVisible();
    await holds(`Settings, ${id}`, '[data-testid="perps-settings"]', 7);
  }
});

// Catches: an alert's keys, fields, tabs and price steps drawn at the desktop's size on a phone, where a finger misses them;
// the check above opens every other part of the desk and never the alerts.
test('desk at 390x844: every control of the alerts takes a press 44px wide and tall, in the list and in the form', async ({ page }) => {
  let store;
  await openDesk(page, 390, 844, async () => {
    store = await routeDeskAlerts(page);
  });
  const bell = page.getByTestId('perps-alerts-bell');
  if (!(await bell.isVisible())) await page.getByTestId('perps-bar-more').click();
  await bell.click();
  const list = page.getByTestId('perps-alerts');
  const form = page.getByTestId('perps-alert-dialog');
  const holds = async (where, root, least) => {
    const { checked, missed } = await pressAll(page, `[data-testid="${root}"]`);
    expect.soft(missed, where).toEqual([]);
    expect(checked, where).toBeGreaterThan(least);
  };
  await page.getByTestId('perps-alerts-new').click();
  await holds('New alert', 'perps-alert-dialog', 10);
  await form.getByRole('textbox', { name: 'Target price' }).fill('61000');
  await form.getByTestId('perps-alert-save').click();
  await expect(form).toHaveCount(0);
  expect(store.writes).toHaveLength(1);
  await expect(list.getByTestId('perps-alert-row')).toHaveCount(1);
  await holds('Manage', 'perps-alerts', 6);
  await list.getByRole('button', { name: /^Edit the alert/ }).click();
  await holds('Edit', 'perps-alert-dialog', 9);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await list.getByRole('tab', { name: 'Activity' }).click();
  await holds('Activity', 'perps-alerts', 2);
});
