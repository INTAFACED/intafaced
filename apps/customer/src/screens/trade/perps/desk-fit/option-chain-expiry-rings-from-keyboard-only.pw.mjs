import { expect, test } from '@playwright/test';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The option chain's expiry list while pressed (issue 13829, the desk-parity reading's `Exp Dec # (#D)`): the reference's
// list is a key, and a key pressed by the pointer draws no focus ring. Chromium rings a native list on a click as if it came
// from the keyboard, so ours drew its edge, ring and outline while pressed. Pressed by the pointer it now keeps its edge as
// it was under the pointer; reached from the keyboard, or once a key is pressed in it, it still draws the kit's ring.
const edge = (el) => {
  const s = getComputedStyle(el);
  return { border: s.borderTopColor, shadow: s.boxShadow, outline: s.outlineStyle };
};

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the chain's expiry list rings from the keyboard, never from a pointer press`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    if (width < 1024) await showPart(page, 'Options');
    const expiry = page.getByTestId('perps-option-chain').getByLabel('Expiry');
    await expect(expiry).toBeVisible();
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });

    await expiry.hover();
    const hovered = await expiry.evaluate(edge);
    expect(hovered.outline).toBe('none');
    await page.mouse.down();
    expect(await expiry.evaluate((el) => el.matches(':focus'))).toBe(true);
    expect(await expiry.evaluate(edge)).toEqual(hovered);
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await page.keyboard.press('Escape');

    // A key pressed in it brings the ring back.
    await page.keyboard.press('Shift');
    expect(await expiry.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    expect((await expiry.evaluate(edge)).outline).not.toBe('none');

    // Reached from the keyboard alone, by Tab from the key before it: the ring.
    await page.mouse.click(1, 1);
    await expiry.evaluate((el) => {
      const keys = [...el.closest('.lo-chain-controls').querySelectorAll('button,select,input')];
      keys[keys.indexOf(el) - 1].focus();
    });
    await page.keyboard.press('Tab');
    expect(await expiry.evaluate((el) => document.activeElement === el && el.matches(':focus-visible'))).toBe(true);
    expect((await expiry.evaluate(edge)).outline).not.toBe('none');
  });
