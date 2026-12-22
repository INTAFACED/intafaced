import { expect, test } from '@playwright/test';
import { openDesk, openTradeDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';

useDemoNode();

const FIRST = ['market', 'status', 'side', 'type', 'amount'];
const PRICED = [...FIRST, 'filled', 'limit'];
const TIMED = [...PRICED, 'time'];

const columnsOf = (orders) =>
  orders.locator('.lt-table[data-view]').evaluate((table) => {
    const view = table.closest('.lt-table-scroll').getBoundingClientRect();
    const rows = [...table.querySelectorAll(':scope > tbody > tr')];
    const boxesOf = (cell) => {
      const boxes = [...cell.querySelectorAll('.pd-type')].map((one) => one.getBoundingClientRect());
      const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        if (texts.currentNode.parentElement.getBoundingClientRect().width <= 1.5) continue;
        const words = document.createRange();
        words.selectNodeContents(texts.currentNode);
        boxes.push(...words.getClientRects());
      }
      return boxes;
    };
    const lies = (cell) => boxesOf(cell).every((r) => r.left >= view.left - 0.5 && r.right <= view.right + 0.5);
    return Object.fromEntries(
      [...table.querySelectorAll(':scope > thead > tr > th[data-col-key]')].flatMap((head, at) => {
        if (head.textContent.trim() === '') return [];
        const cells = [head, ...rows.map((row) => row.children[at])];
        const hidden = cells.every((cell) => cell.hasAttribute('data-cut') || cell.getBoundingClientRect().left >= view.right - 0.5);
        return [[head.dataset.colKey, hidden ? 'hidden' : cells.every(lies) ? 'whole' : 'cut']];
      }),
    );
  });

for (const [width, height, open, needed] of [
  [1440, 900, openTradeDesk, FIRST],
  [1920, 1080, openDesk, PRICED],
  [2560, 1440, openDesk, TIMED],
  [5120, 1440, openDesk, TIMED],
])
  // Catches: "Today, 03:53:" cut at the panel's edge, or an order's amount and price given up while its realised result still shows.
  test(`desk at ${width}x${height}: a recent order gives up its result before its price, its price before its amount, and no column is cut`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await open(page, width, height, async () => {
      await publishLiveFigures(page);
      await routeBusyAccount(page);
    });
    const orders = page.getByTestId('perps-recent-orders');
    await expect(orders.locator('tbody tr')).toHaveCount(10, { timeout: 30_000 });
    if (process.env.PERPS_FIT_SHOTS) {
      await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/recent-orders-desk-${width}.png` });
      await orders.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/recent-orders-${width}.png` });
    }
    await expect.poll(async () => Object.entries(await columnsOf(orders)).filter(([, state]) => state === 'cut')).toEqual([]);
    const columns = await columnsOf(orders);
    const shown = Object.keys(columns).filter((key) => columns[key] === 'whole');
    expect(shown.slice(0, needed.length), JSON.stringify(columns)).toEqual(needed);
    if (columns.realised === 'whole') expect(Object.values(columns)).not.toContain('hidden');

    const times = await orders.locator('tbody [data-cell="time"]').allInnerTexts();
    expect(times.filter((one) => !/^\d{2}:\d{2}:\d{2}$|^\d{1,2} [A-Z][a-z]{2}, \d{2}:\d{2}$/.test(one.trim()))).toEqual([]);
    const stop = orders.locator('.pd-type').first();
    await expect(stop).toHaveAttribute('data-short', /^Stop [\d,.]+$/);
    await expect(stop).toHaveText(/^Stop loss at [\d,.]+: armed \(.+\)$/);
    const room = await orders.evaluate(
      (el) => el.getBoundingClientRect().width / parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    const drawn = await stop.evaluate((el) => getComputedStyle(el, '::before').content);
    expect(/Stop [\d,.]+/.test(drawn), `at ${room}rem the stop is said ${room < 75 ? 'short' : 'in full'}`).toBe(room < 75);
  });
