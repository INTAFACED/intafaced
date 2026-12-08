import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The option chain's underlying price as the reference draws it (issue 13829, the desk-parity reading's `$###.## /
// $##.##`): a round key 32 tall, 13/700 with 12 at each end and no motion, in a row that sticks to the chain's edge while
// the strikes around it are scrolled away. Pressed, it brings those strikes back into the chain's middle. On a phone it
// stays whole inside the chain.
for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the chain's underlying price is the reference's round key that brings its strikes back`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    const key = chain.getByRole('button', { name: /^Underlying price 59,990/ });
    await expect(key).toBeVisible();

    const look = await key.evaluate((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const px = (v) => `${Math.round(Number.parseFloat(v))}px`;
      return {
        height: Math.round(r.height),
        round: Number.parseFloat(s.borderTopLeftRadius) >= r.height / 2 - 0.5,
        font: `${s.fontSize} ${s.fontWeight}`,
        pad: [px(s.paddingInlineStart), px(s.paddingInlineEnd)],
        still: s.transitionDuration.split(',').every((d) => Number.parseFloat(d) === 0),
        cut: el.scrollWidth > el.clientWidth + 0.5,
        start: r.left,
        end: r.right,
      };
    });
    expect([look.height, look.round, look.font, look.pad, look.still, look.cut]).toEqual([
      32,
      true,
      '13px 700',
      ['12px', '12px'],
      true,
      false,
    ]);
    const panel = await chain.boundingBox();
    expect(look.start).toBeGreaterThanOrEqual(panel.x - 0.5);
    expect(look.end).toBeLessThanOrEqual(panel.x + panel.width + 0.5);

    // A computer's chain scrolls inside its panel (a phone's grows with its strikes and the page scrolls). Scrolled to
    // either end, the row stays in view at the chain's edge; pressed, the strikes either side of the price meet in the
    // chain's middle. The demo world lists few strikes, so the chain is cut short here to make it scroll.
    if (width < 1024) return;
    const table = chain.locator('.chain-table');
    await table.evaluate((el) => {
      el.style.flex = '0 0 auto';
      el.style.blockSize = '11rem';
    });
    const where = () =>
      table.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const row = el.querySelector('.chain-atm');
        const after = row.nextElementSibling.getBoundingClientRect();
        const at = row.getBoundingClientRect();
        return {
          top: box.top,
          bottom: box.bottom,
          middle: box.top + el.clientHeight / 2,
          line: after.top,
          row: [at.top, at.bottom],
          scrolls: el.scrollHeight > el.clientHeight + 1,
          at: el.scrollTop,
          max: el.scrollHeight - el.clientHeight,
        };
      });
    const before = await where();
    expect(before.scrolls).toBe(true);
    for (const end of ['top', 'bottom']) {
      await table.evaluate((el, to) => el.scrollTo({ top: to === 'top' ? 0 : el.scrollHeight }), end);
      const now = await where();
      expect(now.row[0], end).toBeGreaterThanOrEqual(now.top - 0.5);
      expect(now.row[1], end).toBeLessThanOrEqual(now.bottom + 0.5);
      await key.click();
      const after = await where();
      // As near the middle as the chain scrolls: a price near its first or last strike leaves the chain at that end.
      const centred = Math.abs(after.line - after.middle) <= 2;
      const atEnd = after.at <= 1 || after.at >= after.max - 1;
      expect(centred || atEnd, JSON.stringify({ end, now, after })).toBe(true);
      expect(after.at !== now.at || centred, JSON.stringify({ end, now, after })).toBe(true);
    }
  });
