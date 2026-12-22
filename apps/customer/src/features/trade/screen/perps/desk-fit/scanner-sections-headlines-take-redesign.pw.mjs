import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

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
    await expect.soft(page.getByTestId('perps-asset-headlines').locator('.news-row').nth(2)).toBeVisible();
    const m = await measure(page);

    expect.soft(m.heads.length).toBeGreaterThan(3);
    for (const head of m.heads) expect.soft(head, head.words).toMatchObject({ size: '13px', weight: '540' });

    expect.soft(m.tip, 'an (i) after Recent headlines').not.toBeNull();
    expect.soft(m.tip.left - m.words.right).toBeGreaterThanOrEqual(2);
    expect.soft(m.tip.left - m.words.right).toBeLessThanOrEqual(8);
    expect.soft(Math.abs((m.tip.top + m.tip.bottom) / 2 - (m.words.top + m.words.bottom) / 2)).toBeLessThanOrEqual(2);

    expect.soft(m.rows.map((r) => r.lines)).toEqual([2, 2, 2]);
    for (const r of m.rows) {
      expect.soft(Math.abs(r.age.width - 35.2), `${r.words}: badge width`).toBeLessThanOrEqual(0.6);
      expect.soft(Math.abs((r.ageWords.left + r.ageWords.right) / 2 - (r.age.left + r.age.right) / 2)).toBeLessThanOrEqual(1);
      expect.soft(r.source.top - r.title.bottom, `${r.words}: source under the headline`).toBeGreaterThanOrEqual(2);
      expect.soft(r.source.top - r.title.bottom, `${r.words}: source under the headline`).toBeLessThanOrEqual(5);
      expect.soft(Math.round(r.arrow.width), `${r.words}: arrow`).toBe(16);
      expect.soft(Math.abs(r.arrow.top - r.title.top), `${r.words}: arrow level with the first line`).toBeLessThanOrEqual(2);
    }

    await page.route(/\/api\/trade\/trpc\/facts\.headlines/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const headlines = answer.json.result.data.headlines.map((h, i) => (i === 2 ? { ...h, title: 'TEST short headline' } : h));
      return route.fulfill({
        status: answer.status,
        json: { ...answer.json, result: { data: { ...answer.json.result.data, headlines } } },
      });
    });
    await page.reload();
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scanner').click();
    await expect.soft(page.getByTestId('perps-asset-headlines').locator('.news-title').nth(2)).toHaveText('TEST short headline');
    const short = await measure(page);
    expect.soft(short.rows[2].lines).toBe(1);
    expect.soft(short.rows[2].source.top - short.rows[2].title.bottom).toBeGreaterThanOrEqual(2);
    expect.soft(short.rows[2].source.top - short.rows[2].title.bottom).toBeLessThanOrEqual(5);
  });
}
