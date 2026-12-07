// The redesign's scanner picture (S03, issue 12921), in a production build on the demo world (perps-fit.playwright.config.mjs):
// each ready-made scan key (Daily gainers, Daily losers…) is a solid key in the raised grey, #2c2c2c on the #141414 panel,
// with no edge, its words bold in the main text colour, 4px corners and 9 from its edge to its words. "Add filter" is the
// same words with no fill behind them. The desk drew outlined keys on a darker fill with muted words, 7px corners and 12 in.
// A key that is on stays told apart by the up colour's ring. Checked on the Scanner layout at 1710x985 and 1440x900.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the scanner's ready-made scan keys are S03's solid grey keys, Add filter has no fill`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const chips = page.locator('.scan-chips').first();
    await expect(chips).toBeVisible();
    const read = () =>
      chips.evaluate((group) => {
        // The kit's own values, resolved the way the keys resolve them.
        const probe = document.createElement('span');
        probe.style.cssText = 'background: var(--lit-solid-bg-raised); color: var(--lit-text-1); border-radius: var(--lit-radius-chip)';
        group.append(probe);
        const kit = getComputedStyle(probe);
        const tokens = { raised: kit.backgroundColor, text1: kit.color, chip: kit.borderTopLeftRadius };
        probe.remove();
        return [...group.querySelectorAll('.scan-chip')].map((key) => {
          const cs = getComputedStyle(key);
          return {
            words: key.textContent.trim(),
            filled: cs.backgroundColor === tokens.raised,
            clear: cs.backgroundColor === 'rgba(0, 0, 0, 0)',
            edge: cs.borderTopWidth,
            mainText: cs.color === tokens.text1,
            weight: cs.fontWeight,
            corners: cs.borderTopLeftRadius === tokens.chip ? 'chip' : cs.borderTopLeftRadius,
            inset: cs.paddingInlineStart,
            ring: cs.boxShadow,
          };
        });
      });
    const keys = await read();
    const ready = keys.filter((k) => k.words !== 'Add filter');
    expect(ready.length).toBeGreaterThan(0);
    for (const k of ready)
      expect([k.filled, k.edge, k.mainText, k.weight, k.corners, k.inset, k.ring], k.words).toEqual([
        true,
        '0px',
        true,
        '700',
        'chip',
        '9px',
        'none',
      ]);
    const add = keys.find((k) => k.words === 'Add filter');
    expect([add.clear, add.edge, add.mainText, add.weight], 'Add filter').toEqual([true, '0px', true, '700']);

    // A key that is on keeps its fill and is told apart by a ring in the up colour.
    await chips.locator('.scan-chip').first().click();
    await expect(page.locator('.scan-chip[aria-pressed="true"]').first()).toBeVisible();
    const on = await page
      .locator('.scan-chip[aria-pressed="true"]')
      .first()
      .evaluate((key) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--green)';
        key.append(probe);
        const green = getComputedStyle(probe).color;
        probe.remove();
        const cs = getComputedStyle(key);
        return { ringInUp: cs.boxShadow.includes(green) && cs.boxShadow.includes('inset'), edge: cs.borderTopWidth };
      });
    expect(on).toEqual({ ringInUp: true, edge: '0px' });
  });
