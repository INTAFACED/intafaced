import { expect, test } from '@playwright/test';
import { openDesk, startScan, useDemoNode } from '../testing/desk-fit.test-util.mjs';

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
    const add = page.getByTestId('perps-scan-filter');
    await expect(add).toHaveText('Add filter');
    const [named, key] = await Promise.all([page.getByTestId('perps-scan-saved').boundingBox(), add.boundingBox()]);
    expect(key.x, 'Add filter stands to the right of the scan’s name').toBeGreaterThanOrEqual(named.x + named.width - 0.5);
    if (width < 1710) {
      await expect(page.locator('.scan-chips'), 'a narrow scanner keeps its height for rows').toHaveCount(0);
      const starts = page.getByTestId('perps-scan-starts');
      const chosen = (name) => starts.getByRole('button', { name, exact: true });
      await page.getByTestId('perps-scan-saved').click();
      await expect(chosen('Every market')).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Escape');
      await startScan(page, 'Biggest gainers');
      await expect(page.getByTestId('perps-scan-saved')).toHaveText('Biggest gainers');
      await page.getByTestId('perps-scan-saved').click();
      await expect(chosen('Biggest gainers')).toHaveAttribute('aria-pressed', 'true');
      await expect(chosen('Every market')).toHaveAttribute('aria-pressed', 'false');
      return;
    }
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
    expect(keys.map((k) => k.words)).toContain('Biggest gainers');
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
