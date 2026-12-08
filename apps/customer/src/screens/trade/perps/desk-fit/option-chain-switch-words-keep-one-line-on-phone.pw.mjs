import { expect, test } from '@playwright/test';
import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openOptionChain } from '../testing/options-world.test-util.mjs';

useDemoNode();

// S16: on a phone the chain's Buy/Sell and Call/Put stay two compact switches whose words each keep one line,
// also with an expiry in another year, whose longer name ("Exp Mar 26, 2027 (121D)") widens the expiry list beside them.
test('desk at 390x844: the chain keeps Buy, Sell, Call and Put on one line each, with a next-year expiry picked (#14652)', async ({
  page,
}) => {
  const chain = await openOptionChain(page, 390, 844);
  const expiry = chain.getByLabel('Expiry');
  await expect(expiry).toBeVisible();
  const nextYear = await expiry.locator('option').evaluateAll((all) => all.find((o) => /20\d\d/.test(o.textContent))?.value);
  expect(nextYear, 'the demo chain lists an expiry in another year').toBeTruthy();
  await expiry.selectOption(nextYear);
  for (const word of ['Buy', 'Sell', 'Call', 'Put']) {
    const key = chain.locator('.lo-chain-seg-btn', { hasText: new RegExp(`^${word}$`) });
    const line = await key.evaluate((el) => {
      // The word's own text (its hidden round button aside): one line box per line it takes.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const tops = new Set();
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(text);
        for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top));
      }
      return { lines: tops.size, cut: el.scrollWidth > el.clientWidth + 0.5 };
    });
    expect(line, word).toEqual({ lines: 1, cut: false });
  }
  // The row stays inside the panel: nothing runs past the window's edge.
  const row = await chain.locator('.lo-chain-controls').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(row).toBeLessThanOrEqual(0.5);
});
