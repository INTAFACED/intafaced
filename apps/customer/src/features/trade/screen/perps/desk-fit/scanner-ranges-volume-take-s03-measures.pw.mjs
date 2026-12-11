// Issue 12921 (findings 9 and 12 of the picture review on 62bb771): the redesign's scanner picture (S03, at 1710×985)
// draws the asset panel's ranges as a track 8 tall whose top is 18 under the title's middle, the price now a mark 4 wide
// and as tall as the track, the low and high 15 under it and the next title 40 below them; its volume rows stand 24 apart.
// Ours drew a track 5 tall with a mark 11 tall over it, 25 under the title, and rows 27.5 apart; and in a 1440 room
// "Open interest" broke onto two lines beside "28.4K BTC".
import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** The asset panel's range sections and volume rows, measured in the page. */
const measure = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, middle: r.top + r.height / 2 };
    };
    const asset = document.querySelector('[data-testid="perps-asset-headlines"]').closest('.pd-own');
    const ranges = [...asset.querySelectorAll('.scan-section')]
      .filter((s) => s.querySelector('.range-bar'))
      .map((s) => ({
        title: box(s.querySelector('.scan-section-head')),
        bar: box(s.querySelector('.range-bar')),
        mark: box(s.querySelector('.range-marker')),
        labels: box(s.querySelector('.range-labels')),
      }));
    const grid = asset.querySelector('.volume-grid');
    const pairs = [...grid.querySelectorAll('.vol-pair')].map((p) => {
      const label = p.querySelector('.vol-label');
      return {
        words: label.textContent,
        pair: box(p),
        label: box(label),
        line: parseFloat(getComputedStyle(label).lineHeight) || parseFloat(getComputedStyle(label).fontSize) * 1.3,
      };
    });
    return { ranges, grid: box(grid), pairs };
  });

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the scanner's ranges and volume rows take S03's measures, every label on one line (#12921)`, async ({
    page,
  }) => {
    await openDesk(page, width, height, () => publishLiveFigures(page));
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scanner').click();
    await expect(page.getByTestId('perps-asset-headlines').locator('.news-row').first()).toBeVisible();
    await expect(page.locator('.pd-own .range-marker')).toHaveCount(2);
    await expect(page.locator('.pd-own .vol-pair').filter({ hasText: 'Open interest' })).toContainText('BTC');
    const m = await measure(page);

    expect(m.ranges).toHaveLength(2);
    for (const [i, r] of m.ranges.entries()) {
      const at = `range ${i + 1}`;
      expect(Math.abs(r.bar.height - 8), `${at}: the track 8 tall`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(r.mark.width - 4), `${at}: the mark 4 wide`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(r.mark.top - r.bar.top), `${at}: the mark starts with the track`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(r.mark.height - r.bar.height), `${at}: the mark as tall as the track`).toBeLessThanOrEqual(0.5);
      expect(r.bar.top - r.title.middle, `${at}: the track under the title`).toBeGreaterThanOrEqual(16.5);
      expect(r.bar.top - r.title.middle, `${at}: the track under the title`).toBeLessThanOrEqual(20);
      expect(r.labels.middle - r.bar.bottom, `${at}: low and high under the track`).toBeGreaterThanOrEqual(13.5);
      expect(r.labels.middle - r.bar.bottom, `${at}: low and high under the track`).toBeLessThanOrEqual(16);
    }
    const next = m.ranges[1].title.middle - m.ranges[0].labels.middle;
    expect(next, 'the 52-week title under the 24-hour low and high').toBeGreaterThanOrEqual(38);
    expect(next, 'the 52-week title under the 24-hour low and high').toBeLessThanOrEqual(41.5);

    expect(m.pairs.length).toBeGreaterThanOrEqual(4);
    const rows = [...new Set(m.pairs.map((p) => Math.round(p.pair.middle)))].sort((a, b) => a - b);
    for (let i = 1; i < rows.length; i++) {
      expect(Math.abs(rows[i] - rows[i - 1] - 24), `volume rows 24 apart: ${rows.join(', ')}`).toBeLessThanOrEqual(1);
    }
    for (const p of m.pairs) {
      expect(p.label.height, `${p.words} on one line`).toBeLessThanOrEqual(p.line + 1);
      expect(p.pair.left, `${p.words} inside the panel`).toBeGreaterThanOrEqual(m.grid.left - 0.5);
      expect(p.pair.right, `${p.words} inside the panel`).toBeLessThanOrEqual(m.grid.right + 0.5);
    }
  });
}
