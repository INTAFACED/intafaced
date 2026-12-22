import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
])
  test(`desk at ${width}x${height}: the scanner's ready-made scan keys are small quiet keys on one wash, and the chosen one is brighter with a check`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    const chips = page.locator('.scan-chips').first();
    await expect(chips).toBeVisible();
    const read = () =>
      chips.evaluate((group) => {
        const probe = document.createElement('span');
        probe.style.cssText = 'background: var(--ds-summit-wash); color: var(--lit-text-2); border-radius: var(--lit-radius-chip)';
        group.append(probe);
        const kit = getComputedStyle(probe);
        const tokens = { wash: kit.backgroundColor, quiet: kit.color, chip: kit.borderTopLeftRadius };
        probe.remove();
        return [...group.querySelectorAll('.scan-chip')].map((key) => {
          const cs = getComputedStyle(key);
          return {
            words: key.textContent.trim(),
            filled: cs.backgroundColor === tokens.wash && tokens.wash !== 'rgba(0, 0, 0, 0)',
            edge: cs.borderTopWidth,
            quiet: cs.color === tokens.quiet,
            weight: cs.fontWeight,
            corners: cs.borderTopLeftRadius === tokens.chip ? 'chip' : cs.borderTopLeftRadius,
            inset: cs.paddingInlineStart,
            ring: cs.boxShadow,
          };
        });
      });
    const keys = await read();
    expect(keys.map((k) => k.words)).toContain('Add filter');
    expect(keys.length).toBeGreaterThan(1);
    for (const k of keys)
      expect([k.filled, k.edge, k.quiet, k.weight, k.corners, k.inset, k.ring], k.words).toEqual([
        true,
        '0px',
        true,
        '540',
        'chip',
        '8px',
        'none',
      ]);

    await chips.locator('.scan-chip').first().click();
    if (width < 1710) {
      const now = page.getByTestId('perps-scan-starts');
      await expect(now).toHaveText('Biggest gainers');
      await now.click();
      const first = page.getByRole('menuitemradio', { name: 'Biggest gainers', exact: true });
      await expect(first).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByRole('menuitemradio', { name: 'Every market', exact: true })).toHaveAttribute('aria-checked', 'false');
      return;
    }
    await expect(page.locator('.scan-chip[aria-pressed="true"]').first()).toBeVisible();
    const on = await page
      .locator('.scan-chip[aria-pressed="true"]')
      .first()
      .evaluate((key) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--lit-text-1)';
        key.append(probe);
        const bright = getComputedStyle(probe).color;
        probe.remove();
        const cs = getComputedStyle(key);
        const mark = getComputedStyle(key, '::before');
        return {
          bright: cs.color === bright,
          checked: mark.content !== 'none' && mark.borderBottomWidth !== '0px',
          edge: cs.borderTopWidth,
        };
      });
    expect(on).toEqual({ bright: true, checked: true, edge: '0px' });
  });
