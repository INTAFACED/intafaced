import { expect, test } from '@playwright/test';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The option chain's switches as the reference draws them (issue 13829, the desk-parity reading's `input`): Buy or Sell,
// Call or Put and the chain's views are each a group of round buttons the size of the browser's own (13, round, no
// motion), hidden under the words a person presses, and looking the same chosen or not; the words draw the switch, 24
// tall. A screen reader hears one choice of a few, and the arrow keys move between them.
for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the chain's switches are the reference's hidden round buttons under their words`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    await expect(chain.getByLabel('Expiry')).toBeVisible();

    const groups = [chain.getByRole('radiogroup', { name: 'Buy or sell' }), chain.getByRole('radiogroup', { name: 'Call or put' })];
    if (width >= 1024) groups.push(page.getByRole('radiogroup', { name: 'Options chain view' }));
    for (const group of groups) {
      const radios = await group.locator('input[type=radio]').evaluateAll((all) =>
        all.map((el) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          const words = el.closest('label').getBoundingClientRect();
          const look = [
            'backgroundColor',
            'color',
            'borderTopColor',
            'borderTopWidth',
            'boxShadow',
            'opacity',
            'transform',
            'fontWeight',
            'textDecorationLine',
          ]
            .map((k) => s[k])
            .join('|');
          return {
            size: [Math.round(r.width), Math.round(r.height)],
            round: Number.parseFloat(s.borderTopLeftRadius) >= r.height / 2 - 0.5 || s.borderTopLeftRadius === '50%',
            still: s.transitionDuration.split(',').every((d) => Number.parseFloat(d) === 0),
            hidden: s.clipPath === 'inset(50%)',
            look,
            checked: el.checked,
            words: Math.round(words.height),
          };
        }),
      );
      expect(radios.length).toBeGreaterThan(1);
      for (const one of radios) expect([one.size, one.round, one.still, one.hidden, one.words]).toEqual([[13, 13], true, true, true, 24]);
      expect(radios.filter((one) => one.checked)).toHaveLength(1);
      expect(new Set(radios.map((one) => one.look)).size, JSON.stringify(radios)).toBe(1);
    }

    // Pressing the words chooses; the arrow key moves the choice and rings the words, not the hidden button.
    const side = groups[1];
    await side.getByText('Put', { exact: true }).click();
    await expect(side.getByRole('radio', { name: 'Put' })).toBeChecked();
    await side.getByRole('radio', { name: 'Put' }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(side.getByRole('radio', { name: 'Call' })).toBeChecked();
    await expect(side.getByRole('radio', { name: 'Call' })).toBeFocused();
    const ring = await side.locator('label:has(> input:checked)').evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(ring).toBe('solid');
  });
