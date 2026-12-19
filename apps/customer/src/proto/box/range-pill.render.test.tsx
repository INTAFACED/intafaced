// @vitest-environment node
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { RangeTabs } from './PriceCard';

const css = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Catches: the chosen range drawn as tall as its heading and touching the price card, or a range too small for a thumb
it('keeps the ranges small pills with space around them, and still lets a thumb press them, in the real styles', async () => {
  const sheets = ['../../../../../packages/ui/src/app/app.css', './measures.css', './box.css'].map(css).join('\n');
  const ranges = renderToStaticMarkup(<RangeTabs listen={false} menu={false} />);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(
      `<style>${sheets}</style><body class="app" data-system="app" data-palette="titanium"><div class="bx" style="padding-block:60px"><div class="bx-grp bx-grp-price">Price ${ranges}</div></div>`,
    );
    const measure = () =>
      page.evaluate(() => {
        const heading = document.querySelector('.bx-grp-price')!.getBoundingClientRect();
        return [...document.querySelectorAll('[data-bx="range"]')].map((button) => {
          const pill = button.getBoundingClientRect();
          const across = (pill.left + pill.right) / 2;
          let reach = 0;
          for (let y = 0; y < 200; y += 1) if (document.elementFromPoint(across, y) === button) reach += 1;
          return { tall: pill.height, above: pill.top - heading.top, below: heading.bottom - pill.bottom, reach };
        });
      });
    await page.setViewportSize({ width: 1440, height: 900 });
    const wide = await measure();
    expect(wide).toHaveLength(4);
    expect(new Set(wide.map((pill) => pill.tall)).size).toBe(1);
    for (const pill of wide) {
      expect(pill.tall).toBeLessThanOrEqual(24);
      expect(pill.above).toBeGreaterThanOrEqual(4);
      expect(pill.below).toBeGreaterThanOrEqual(4);
    }
    await page.setViewportSize({ width: 390, height: 800 });
    for (const pill of await measure()) expect(pill.reach).toBeGreaterThanOrEqual(43);
  } finally {
    await browser.close();
  }
});
