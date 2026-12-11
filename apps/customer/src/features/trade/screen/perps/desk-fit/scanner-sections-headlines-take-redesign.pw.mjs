import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** The asset panel's section titles, Recent headlines' (i) and each headline row's parts, measured in the page. */
const measure = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const asset = document.querySelector('[data-testid="perps-asset-headlines"]').closest('.pd-own');
    const heads = [...asset.querySelectorAll('.scan-section-head')].map((h) => ({
      words: h.textContent.trim(),
      size: getComputedStyle(h).fontSize,
      weight: getComputedStyle(h).fontWeight,
    }));
    const news = asset.querySelector('[data-testid="perps-asset-headlines"]');
    const title = news.querySelector('.scan-section-head');
    const words = document.createRange();
    words.selectNodeContents(title.firstChild);
    const tip = news.querySelector('[data-testid="perps-asset-headlines-tip"]');
    const rows = [...news.querySelectorAll('.news-row')].map((row) => {
      const age = row.querySelector('.news-age');
      const ageWords = document.createRange();
      ageWords.selectNodeContents(age);
      const t = row.querySelector('.news-title');
      const lines = Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight));
      return {
        age: box(age),
        ageWords: box(ageWords),
        title: box(t),
        words: t.textContent,
        lines: t.scrollHeight > t.clientHeight + 1 ? 2 : lines,
        source: box(row.querySelector('.news-source')),
        arrow: box(row.querySelector('.news-arrow')),
      };
    });
    return { heads, words: box(words), tip: tip && box(tip), rows };
  });

// Issue 12921 (finding 3 and 4 of the picture review on 3fc08f2): the scanner's asset panel takes the redesign's scanner
// picture (S03) and its own code: section titles at 15, weight 400; an (i) after Recent headlines; each headline's age in a
// badge of one width (2.2rem at its 16px rem: 35.2) with the age centred; the source straight under the headline, 4 below
// even when the headline is one line; and the ↗ a 16px mark level with the headline's first line.
for (const [width, height] of [
  [1710, 985],
  [1440, 900],
]) {
  test(`desk at ${width}x${height}: the scanner's asset sections and headlines take the redesign's S03 measures (issue 12921)`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scanner').click();
    await expect(page.getByTestId('perps-asset-headlines').locator('.news-row').nth(2)).toBeVisible();
    const m = await measure(page);

    expect(m.heads.length).toBeGreaterThan(3);
    for (const head of m.heads) expect(head, head.words).toMatchObject({ size: '15px', weight: '400' });

    expect(m.tip, 'an (i) after Recent headlines').not.toBeNull();
    expect(m.tip.left - m.words.right).toBeGreaterThanOrEqual(2);
    expect(m.tip.left - m.words.right).toBeLessThanOrEqual(8);
    expect(Math.abs((m.tip.top + m.tip.bottom) / 2 - (m.words.top + m.words.bottom) / 2)).toBeLessThanOrEqual(2);

    // S03's longer headlines are clamped to two lines; the demo world's third is one line in the 1710 room's panel.
    expect(m.rows.map((r) => r.lines)).toEqual(width === 1710 ? [2, 2, 1] : [2, 2, 2]);
    for (const r of m.rows) {
      expect(Math.abs(r.age.width - 35.2), `${r.words}: badge width`).toBeLessThanOrEqual(0.6);
      expect(Math.abs((r.ageWords.left + r.ageWords.right) / 2 - (r.age.left + r.age.right) / 2)).toBeLessThanOrEqual(1);
      expect(r.source.top - r.title.bottom, `${r.words}: source under the headline`).toBeGreaterThanOrEqual(2);
      expect(r.source.top - r.title.bottom, `${r.words}: source under the headline`).toBeLessThanOrEqual(5);
      expect(Math.round(r.arrow.width), `${r.words}: arrow`).toBe(16);
      expect(Math.abs(r.arrow.top - r.title.top), `${r.words}: arrow level with the first line`).toBeLessThanOrEqual(2);
    }
  });
}
