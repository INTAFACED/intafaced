import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

/** The ticket's Long, Short and More order options keys: each one's drawn height. */
async function keyHeights(ticket) {
  const keys = {
    Long: ticket.locator("[data-lit-part='sides'] button").first(),
    Short: ticket.locator("[data-lit-part='sides'] button").last(),
    More: ticket.getByRole('button', { name: 'More order options' }),
  };
  const heights = {};
  for (const [name, key] of Object.entries(keys)) {
    await expect(key, `${name} key`).toBeVisible();
    heights[name] = await key.evaluate((el) => el.getBoundingClientRect().height);
  }
  return heights;
}

/** Sets the page's root text, returns what it reads back. */
async function setRoot(page, px) {
  return page.evaluate((size) => {
    document.documentElement.style.fontSize = `${size}px`;
    return getComputedStyle(document.documentElement).fontSize;
  }, px);
}

// Issue 13502: on a phone with the text at 200% (the page's root text doubled), "Margin available" printed over its own
// second line, and the Long, Short and More order options keys kept their size while the words around them grew.
test('desk at 390x844 with 200% text: no line of the estimate drawn over another, Long, Short and More grow with the text', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('14px');
  await page.getByTestId('perps-chart-long').click();
  const ticket = page.getByTestId('perps-ticket');
  await expect(ticket).toBeInViewport();
  const atNormal = await keyHeights(ticket);

  expect(await setRoot(page, 28)).toBe('28px');
  const atDouble = await keyHeights(ticket);
  for (const name of Object.keys(atNormal)) {
    expect
      .soft(atDouble[name], `${name}: ${atDouble[name]}px at 28px root, ${atNormal[name]}px at 14px root`)
      .toBeGreaterThanOrEqual(atNormal[name] * 1.5);
  }

  const estimate = ticket.getByTestId('perps-ticket-estimate');
  await estimate.scrollIntoViewIfNeeded();
  await expect(estimate.getByTestId('perps-ticket-available')).toContainText('Margin available');
  // Every line box of the estimate's text, in reading order: each starts at or below the end of the line before it.
  const lines = await estimate.evaluate((el) => {
    const boxes = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects())
        if (r.width > 0 && r.height > 0) boxes.push({ top: r.top, bottom: r.bottom, text: node.textContent.trim() });
    }
    // Rects of one line (the cost's words and figure share a row) merge; distinct lines stay apart.
    const rows = [];
    for (const b of boxes.sort((a, c) => a.top - c.top)) {
      const same = rows.find((row) => Math.abs(row.top - b.top) < 1);
      if (same) same.bottom = Math.max(same.bottom, b.bottom);
      else rows.push({ ...b });
    }
    return rows;
  });
  expect(lines.length, JSON.stringify(lines)).toBeGreaterThanOrEqual(2);
  for (let i = 1; i < lines.length; i++) {
    expect
      .soft(lines[i].top, `line ${i} drawn over line ${i - 1}: ${JSON.stringify(lines)}`)
      .toBeGreaterThanOrEqual(lines[i - 1].bottom - 0.5);
  }
});
