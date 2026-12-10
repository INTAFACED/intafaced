import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Issue 12921, finding 8 of the picture review on 62bb771. In the redesign's options picture (S02, measured at 1710x985)
// the chain's controls row is 48 tall and ends on a 1px rule (y 610), with the 40-tall headings under it and their own
// rule at 651. The expiry list ("Exp Dec 4 (5D)", 127 wide) ends in a filled up and down pair, 7 by 12, in the list's
// words' colour (both white), its ink ending 13 from the list's end. Ours had no rule and a grey chevron.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the chain's controls row ends on a rule and its expiry list carries S02's up and down pair (#12921)`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-options').first().click();
    const chain = page.getByTestId('perps-option-chain');
    await expect(chain.getByLabel('Expiry')).toBeVisible();
    const m = await chain.evaluate((root) => {
      const controls = root.querySelector('.lo-chain-controls');
      const head = root.querySelector('.chain-head');
      const select = root.querySelector('.lo-chain-controls select');
      const mark = root.querySelector('.lo-chain-controls .lo-select-chev svg');
      const c = getComputedStyle(controls);
      const box = (el) => el.getBoundingClientRect();
      return {
        controlsHeight: box(controls).height,
        rule: `${c.borderBlockEndWidth} ${c.borderBlockEndStyle}`,
        ruleColour: c.borderBlockEndColor,
        headRuleColour: getComputedStyle(head).borderBlockEndColor,
        headStartsAtRule: Math.abs(box(head).top - box(controls).bottom) <= 0.5,
        headHeight: box(head).height,
        markSize: [box(mark).width, box(mark).height].map(Math.round),
        // The desk lists' drawn chevron (overlays.css) gives way: one mark only.
        drawnChevron: getComputedStyle(select.closest('.lo-select-wrap'), '::after').content,
        markFilled: !mark.querySelector('path').getAttribute('fill') && getComputedStyle(mark.querySelector('path')).fill !== 'none',
        markColour: getComputedStyle(mark).color,
        wordsColour: getComputedStyle(select).color,
        markEndGap: box(select).right - box(mark).right,
        markMiddle: box(mark).top + box(mark).height / 2 - (box(select).top + box(select).height / 2),
      };
    });
    const at = JSON.stringify(m);
    expect(m.controlsHeight, at).toBeCloseTo(49, 0);
    expect(m.rule, at).toBe('1px solid');
    expect(m.ruleColour, at).toBe(m.headRuleColour);
    expect(m.headStartsAtRule, at).toBe(true);
    expect(m.headHeight, at).toBeCloseTo(40, 0);
    expect(m.markSize, at).toEqual([7, 12]);
    expect(m.markFilled, at).toBe(true);
    expect(m.drawnChevron, at).toBe('none');
    expect(m.markColour, at).toBe(m.wordsColour);
    expect(Math.abs(m.markEndGap - 13), at).toBeLessThanOrEqual(0.5);
    expect(Math.abs(m.markMiddle), at).toBeLessThanOrEqual(0.5);
  });
}
