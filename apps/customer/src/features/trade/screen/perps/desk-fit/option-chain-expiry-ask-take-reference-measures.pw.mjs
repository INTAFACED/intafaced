import { expect, test } from '@playwright/test';
import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The option chain's expiry list and its ask keys as the reference draws them (issue 13829, the desk-parity reading): the
// list 32 tall, 13/400, 8 at each side, corners 4, no motion; each ask key 32 tall, 13/700, 8 at each side, corners 4. On a
// phone each stays whole inside the chain. The list's words end before its chevron, as in the redesign's options picture
// (S02, issue 12921: words 9 to 94 in a 127 list, the chevron after them): the list is wide enough for the chevron after
// its chosen name, which the check of every name below holds.
const measure = (el) => {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  // Whole pixels, as the desk-parity reading reads them (rem sizes land a hair off).
  const px = (v) => `${Math.round(Number.parseFloat(v))}px`;
  return {
    height: Math.round(r.height),
    font: `${s.fontSize} ${s.fontWeight}`,
    pad: [px(s.paddingInlineStart), px(s.paddingInlineEnd)],
    corners: px(s.borderTopLeftRadius),
    motion: s.transitionDuration.split(',').every((d) => Number.parseFloat(d) === 0),
    box: { start: r.left, end: r.right },
  };
};

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the chain's expiry list and ask keys take the reference's measures`, async ({ page }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
    const ask = contract.getByRole('button', { name: /at 1,890 TEST$/ });
    await expect(ask).toBeVisible();
    const panel = await chain.boundingBox();
    const whole = (box, what) => {
      expect(box.start, what).toBeGreaterThanOrEqual(panel.x - 0.5);
      expect(box.end, what).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    };

    const expiry = chain.getByLabel('Expiry');
    const list = await expiry.evaluate(measure);
    expect([list.height, list.font, list.pad, list.corners, list.motion]).toEqual([32, '13px 400', ['8px', '8px'], '4px', true]);
    whole(list.box, 'expiry');
    // The chosen expiry's name, set in the list's own font, ends before the chevron's box starts, whichever is chosen: none
    // runs under it or is cut.
    const roomOf = () =>
      expiry.evaluate((select) => {
        const s = getComputedStyle(select);
        const box = select.getBoundingClientRect();
        const chev = select.closest('.lo-select-wrap').querySelector('.lo-select-chev').getBoundingClientRect();
        const pen = document.createElement('canvas').getContext('2d');
        pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        const start = box.left + Number.parseFloat(s.paddingInlineStart) + Number.parseFloat(s.borderLeftWidth);
        const name = select.selectedOptions[0].textContent;
        return { name, end: Math.ceil(start + pen.measureText(name).width), chevron: Math.floor(chev.left), boxEnd: box.right };
      });
    const values = await expiry.evaluate((select) => [...select.options].map((one) => one.value));
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) {
      await expiry.selectOption(value);
      const one = await roomOf();
      expect(one.name).toMatch(/^Exp [A-Z][a-z]{2} \d{1,2}(, \d{4})? \((\d+D|Today)\)$/);
      expect(one.end, JSON.stringify(one)).toBeLessThanOrEqual(one.chevron);
      expect(one.chevron, JSON.stringify(one)).toBeLessThan(one.boxEnd);
      whole((await expiry.evaluate(measure)).box, `expiry ${one.name}`);
    }
    await expiry.selectOption(values[0]);

    await contract.scrollIntoViewIfNeeded();
    const key = await ask.evaluate(measure);
    expect([key.height, key.font, key.pad, key.corners]).toEqual([32, '13px 700', ['8px', '8px'], '4px']);
    whole(key.box, 'ask');
  });
