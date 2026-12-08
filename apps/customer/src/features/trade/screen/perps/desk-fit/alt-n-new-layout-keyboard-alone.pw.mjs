import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 13517: Alt+N opens the New layout choices and puts the keyboard in them, so a trader using only the keyboard
// makes a layout; Escape closes them and takes focus back to the control it was on.
test('desk at 1440x900: Alt+N puts focus on the new layout choices, Escape gives it back, and the keyboard alone makes a layout', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chooser = page.getByRole('dialog', { name: 'New layout' });
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName);

  // Focus on a control in the order panel: Alt+N moves it into the choices, Escape brings it back to that control.
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  const clear = ticket.getByTestId('perps-ticket-clear');
  await clear.focus();
  await expect(clear).toBeFocused();
  await page.keyboard.press('Alt+KeyN');
  await expect(chooser).toBeVisible();
  await expect(page.getByTestId('perps-preset-scratch')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await expect(clear).toBeFocused();

  // Keyboard alone: Alt+N, Tab to the Two charts card, Enter.
  await page.keyboard.press('Alt+KeyN');
  await expect(page.getByTestId('perps-preset-scratch')).toBeFocused();
  const walked = [];
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press('Tab');
    walked.push(await focused());
  }
  expect(walked).toEqual(['perps-preset-trade', 'perps-preset-chart-focus', 'perps-preset-two-charts']);
  await page.keyboard.press('Enter');
  await expect(chooser).toHaveCount(0);
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.getByRole('button', { name: 'Two charts 2', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByTestId('perps-chart-2')).toBeVisible();
});
